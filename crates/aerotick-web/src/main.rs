//! Pure-Rust AeroTick Studio v2.0 Web Server (`axum` + in-process `aerotick-*` crates).
//! Author: Md Shabbir Mia <shabbirmia520@gmail.com>
//! Serves the identical warm-ink AeroTick Studio UI (`public/index.html`) and exposes full
//! parity API routes: `GET /api/examples`, `POST /api/example`, `POST /api/execute`.

use aerotick_abi::{emit_c_header, emit_rust_module};
use aerotick_codegen_llvm::emit_llvm_ir;
use aerotick_lexer::lex;
use aerotick_mir::{MirProgram, SoAStateLayout, lower_to_mir_with_opt};
use aerotick_parser::parse;
use aerotick_sema::{HirProgram, analyze};
use aerotick_span::{Diagnostic, Severity, offset_to_line_col};
use aerotick_vm::{DeterministicVm, NumericMode, VmCheckpoint, run_mir_tests};
use axum::{
    Router,
    extract::{Json, Path as AxumPath},
    http::{HeaderValue, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    path::{Path, PathBuf},
    time::Instant,
};

const INDEX_HTML: &str = include_str!("../../../public/index.html");
const G0_CONST: f64 = 9.80665;
const EARTH_RADIUS_M: f64 = 6_371_000.0;
const DRY_MASS_KG: f64 = 420.0;

#[derive(Deserialize)]
struct ExecuteRequest {
    #[serde(default)]
    filename: Option<String>,
    code: String,
    command: String,
    #[serde(default)]
    jit: bool,
    #[serde(default)]
    llvm: bool,
    #[serde(default)]
    fixed64: bool,
    #[serde(default)]
    ticks: Option<u64>,
    #[serde(default)]
    entities: Option<usize>,
    #[serde(default)]
    dt: Option<f64>,
}

#[derive(Deserialize)]
struct LoadExampleRequest {
    filename: String,
}

#[derive(Serialize)]
struct ExamplesResponse {
    success: bool,
    files: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DiagnosticLabelJson {
    line: u32,
    col: u32,
    width: usize,
    message: String,
    is_primary: bool,
    line_text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StructuredDiagnosticJson {
    code: String,
    severity: String,
    title: String,
    filename: String,
    line: u32,
    col: u32,
    labels: Vec<DiagnosticLabelJson>,
    #[serde(skip_serializing_if = "Option::is_none")]
    help: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TestCaseJson {
    name: String,
    passed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TestSummaryJson {
    passed: usize,
    failed: usize,
    duration_ms: u64,
    cases: Vec<TestCaseJson>,
    units_checked: usize,
    states_checked: usize,
    systems_checked: usize,
    soa_summary: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReplaySummaryJson {
    ticks: u64,
    entities: usize,
    checkpoints: usize,
    rollback_tick: u64,
    size_bytes: usize,
    final_hash: String,
    rollback_hash: String,
    r#match: bool,
    duration_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SimEventJson {
    kind: String,
    label: String,
    t: f64,
    pos_x: f64,
    pos_y: f64,
    detail: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TelemetrySampleJson {
    t: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pos_x: Option<f64>,
    pos_y: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    vel_x: Option<f64>,
    vel_y: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    accel_x: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    accel_y: Option<f64>,
    speed: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pitch_rad: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mass: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rotor_speed: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    quat_drift: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dynamic_pressure_pa: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    specific_energy: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    phase: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TelemetryJson {
    ticks: u64,
    entities: usize,
    dt: f64,
    mode: String,
    sha256: String,
    elapsed_ms: f64,
    model_kind: String,
    integrator_label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    earth_radius: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mu: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    target_alt: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dry_mass: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_quat_drift: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_dynamic_pressure_pa: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    apogee_m: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    apogee_t: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    meco_t: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    energy_drift_pct: Option<f64>,
    events: Vec<SimEventJson>,
    #[serde(skip_serializing_if = "Option::is_none")]
    altitude_history: Option<Vec<TelemetrySampleJson>>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct CommandResponse {
    success: bool,
    output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    formatted: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    diagnostics: Option<Vec<StructuredDiagnosticJson>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    test_summary: Option<TestSummaryJson>,
    #[serde(skip_serializing_if = "Option::is_none")]
    replay_summary: Option<ReplaySummaryJson>,
    #[serde(skip_serializing_if = "Option::is_none")]
    telemetry: Option<TelemetryJson>,
}

struct CompiledUnit {
    hir: HirProgram,
    mir: MirProgram,
    warnings: Vec<Diagnostic>,
}

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/", get(index_page))
        .route("/api/examples", get(list_examples))
        .route("/api/example", post(load_example))
        .route("/api/execute", post(execute_aero))
        .route("/assets/{*path}", get(serve_asset));

    let port: u16 = env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8080);
    let addr = format!("0.0.0.0:{port}");
    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("aerotick-web: failed to bind {addr}: {e}");
            return;
        }
    };
    println!("AeroTick Studio v2.0 (Pure Rust) running at http://{addr}");
    if let Err(e) = axum::serve(listener, app).await {
        eprintln!("aerotick-web: server error: {e}");
    }
}

async fn index_page() -> Html<&'static str> {
    Html(INDEX_HTML)
}

async fn serve_asset(AxumPath(rel): AxumPath<String>) -> Response {
    if rel.contains("..") || rel.starts_with('/') {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let full = Path::new("public").join("assets").join(&rel);
    match fs::read(&full) {
        Ok(bytes) => {
            let mime = match full.extension().and_then(|e| e.to_str()).unwrap_or("") {
                "svg" => "image/svg+xml; charset=utf-8",
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "css" => "text/css; charset=utf-8",
                "js" => "application/javascript; charset=utf-8",
                _ => "application/octet-stream",
            };
            let mut resp = bytes.into_response();
            if let Ok(hv) = HeaderValue::from_str(mime) {
                resp.headers_mut().insert(header::CONTENT_TYPE, hv);
            }
            resp
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn list_examples() -> Json<ExamplesResponse> {
    match fs::read_dir("examples") {
        Ok(entries) => {
            let mut files: Vec<String> = entries
                .filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|f| f.ends_with(".aero"))
                .collect();
            files.sort();
            Json(ExamplesResponse {
                success: true,
                files,
                error: None,
            })
        }
        Err(e) => Json(ExamplesResponse {
            success: false,
            files: Vec::new(),
            error: Some(e.to_string()),
        }),
    }
}

async fn load_example(Json(payload): Json<LoadExampleRequest>) -> Json<CommandResponse> {
    let safe_name = PathBuf::from(&payload.filename)
        .file_name()
        .map(|f| f.to_string_lossy().to_string())
        .unwrap_or_default();

    if safe_name.is_empty() || !safe_name.ends_with(".aero") {
        return Json(CommandResponse {
            success: false,
            output: "Invalid example filename.".to_string(),
            ..Default::default()
        });
    }

    let path = Path::new("examples").join(&safe_name);
    match fs::read_to_string(&path) {
        Ok(content) => Json(CommandResponse {
            success: true,
            output: content,
            ..Default::default()
        }),
        Err(e) => Json(CommandResponse {
            success: false,
            output: format!("Failed to load {}: {e}", path.display()),
            ..Default::default()
        }),
    }
}

fn compile_source(
    filename: &str,
    source: &str,
    optimize: bool,
) -> Result<CompiledUnit, (String, Vec<StructuredDiagnosticJson>)> {
    let (tokens, mut diags) = lex(source);
    let (ast_opt, p_diags) = parse(&tokens, source.len());
    diags.extend(p_diags);

    let hir = match ast_opt {
        Some(ast) => {
            let (h, s_diags) = analyze(&ast);
            diags.extend(s_diags);
            h
        }
        None => {
            let text = render_diagnostics(filename, source, &diags);
            let structured = diags
                .iter()
                .map(|d| to_structured_diag(d, filename, source))
                .collect();
            return Err((text, structured));
        }
    };

    if diags.iter().any(|d| d.severity == Severity::Error) {
        let text = render_diagnostics(filename, source, &diags);
        let structured = diags
            .iter()
            .map(|d| to_structured_diag(d, filename, source))
            .collect();
        return Err((text, structured));
    }

    let mir = lower_to_mir_with_opt(&hir, optimize);
    let warnings = diags
        .into_iter()
        .filter(|d| d.severity == Severity::Warning)
        .collect();
    Ok(CompiledUnit { hir, mir, warnings })
}

fn render_diagnostics(filename: &str, source: &str, diags: &[Diagnostic]) -> String {
    diags
        .iter()
        .map(|d| {
            d.render_to_string(filename, source)
                .unwrap_or_else(|_| format!("[{}] {}\n", d.code, d.title))
        })
        .collect::<Vec<_>>()
        .join("")
}

fn to_structured_diag(d: &Diagnostic, filename: &str, source: &str) -> StructuredDiagnosticJson {
    let src_lines: Vec<&str> = source.lines().collect();
    let mut labels = Vec::with_capacity(d.labels.len());
    let mut first_line = 1u32;
    let mut first_col = 1u32;
    for (idx, lbl) in d.labels.iter().enumerate() {
        let (line, col) = offset_to_line_col(source, lbl.span.start.min(source.len()));
        if idx == 0 {
            first_line = line;
            first_col = col;
        }
        let width = lbl.span.end.saturating_sub(lbl.span.start).max(1);
        let line_text = src_lines
            .get((line.saturating_sub(1)) as usize)
            .copied()
            .unwrap_or("")
            .to_string();
        labels.push(DiagnosticLabelJson {
            line,
            col,
            width,
            message: lbl.message.clone(),
            is_primary: lbl.is_primary,
            line_text,
        });
    }
    StructuredDiagnosticJson {
        code: d.code.to_string(),
        severity: match d.severity {
            Severity::Error => "error".to_string(),
            Severity::Warning => "warning".to_string(),
        },
        title: d.title.clone(),
        filename: filename.to_string(),
        line: first_line,
        col: first_col,
        labels,
        help: d.help.clone(),
    }
}

fn columnar_savings_summary(layout: &SoAStateLayout, entities: usize) -> String {
    let active_bytes: usize = layout.fields.iter().map(|f| f.active_lanes * 8).sum();
    let cols: usize = layout.fields.iter().map(|f| f.active_lanes).sum();
    let padded_foot = layout.cache_lines_64b() * 64 * entities;
    let columnar_foot = active_bytes * entities;
    let saved = padded_foot.saturating_sub(columnar_foot);
    format!(
        "columnar SoA: {active_bytes} B/ent ({cols} cols, 0 B pad, 100.0% util) — saves {saved} B @ {entities} entities"
    )
}

fn format_aero_source(source: &str) -> String {
    let mut out = Vec::new();
    let mut indent: usize = 0;
    for raw in source.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            if out.last().is_some_and(|s: &String| !s.is_empty()) {
                out.push(String::new());
            }
            continue;
        }
        if trimmed.starts_with('}') || trimmed.starts_with(')') {
            indent = indent.saturating_sub(1);
        }
        out.push(format!("{}{trimmed}", "    ".repeat(indent)));
        if trimmed.ends_with('{') || trimmed.ends_with('(') {
            indent += 1;
        }
    }
    while out.last().is_some_and(|s| s.is_empty()) {
        out.pop();
    }
    format!("{}\n", out.join("\n"))
}

fn check_cmd(filename: &str, source: &str) -> CommandResponse {
    let unit = match compile_source(filename, source, true) {
        Ok(u) => u,
        Err((output, diagnostics)) => {
            return CommandResponse {
                success: false,
                output,
                diagnostics: Some(diagnostics),
                ..Default::default()
            };
        }
    };
    let mut lines = vec![format!(
        "Checked '{filename}' — 0 errors, {} warning(s).",
        unit.warnings.len()
    )];
    for (name, dim, scale, _) in &unit.hir.unit_aliases {
        lines.push(format!("  unit {name} = {dim} (scale {scale})"));
    }
    for c in &unit.hir.consts {
        lines.push(format!("  const {}: {:?}", c.name, c.ty));
    }
    for st in &unit.hir.states {
        lines.push(format!("  state {} ({} fields)", st.name, st.fields.len()));
    }
    for f in &unit.hir.functions {
        lines.push(format!("  pure fn {} -> {:?}", f.name, f.return_type));
    }
    for sys in &unit.hir.systems {
        lines.push(format!(
            "  system {}({}: s) [step({}) -> {}]",
            sys.name, sys.dt_param, sys.state_name, sys.next_name
        ));
    }
    for t in &unit.hir.tests {
        lines.push(format!("  test \"{}\"", t.name));
    }
    for b in &unit.hir.top_bindings {
        lines.push(format!("  let {}: {:?}", b.name, b.ty));
    }
    for layout in &unit.mir.layouts {
        lines.push(format!(
            "  soa {} => {} bytes/entity ({} B pad, {}x64B lines, {:.1}% util)",
            layout.state_name,
            layout.total_bytes_per_entity,
            layout.total_padding_bytes_per_entity,
            layout.cache_lines_64b(),
            layout.cache_line_utilization_pct()
        ));
        if layout.total_padding_bytes_per_entity > 0 {
            lines.push(format!(
                "  opt {} => {}",
                layout.state_name,
                columnar_savings_summary(layout, 64)
            ));
        }
    }
    if !unit.warnings.is_empty() {
        lines.push(String::new());
        lines.push(render_diagnostics(filename, source, &unit.warnings));
    }
    CommandResponse {
        success: true,
        output: format!("{}\n", lines.join("\n")),
        ..Default::default()
    }
}

fn test_cmd(filename: &str, source: &str) -> CommandResponse {
    let t0 = Instant::now();
    let unit = match compile_source(filename, source, true) {
        Ok(u) => u,
        Err((output, diagnostics)) => {
            return CommandResponse {
                success: false,
                output,
                diagnostics: Some(diagnostics),
                duration_ms: Some(t0.elapsed().as_millis() as u64),
                ..Default::default()
            };
        }
    };
    let reports = run_mir_tests(&unit.mir);
    let duration_ms = t0.elapsed().as_millis().max(1) as u64;
    let mut failed = 0usize;
    let mut lines = Vec::new();
    for r in &reports {
        if r.passed {
            lines.push(format!("  [PASS] {}", r.name));
        } else {
            failed += 1;
            lines.push(format!(
                "  [FAIL] {}: {}",
                r.name,
                r.message.as_deref().unwrap_or("failed")
            ));
        }
    }
    let soa_summary: Vec<String> = unit
        .mir
        .layouts
        .iter()
        .map(|l| {
            format!(
                "{}: {} B/ent ({:.1}% line util)",
                l.state_name,
                l.total_bytes_per_entity,
                l.cache_line_utilization_pct()
            )
        })
        .collect();
    let passed = reports.len().saturating_sub(failed);
    lines.push(format!(
        "test result: {passed} passed, {failed} failed ({duration_ms} ms)"
    ));
    lines.push(format!(
        "verified: {} unit alias(es), {} state(s), {} system(s)",
        unit.hir.unit_aliases.len(),
        unit.hir.states.len(),
        unit.hir.systems.len()
    ));
    for s in &soa_summary {
        lines.push(format!("  soa {s}"));
    }
    CommandResponse {
        success: failed == 0,
        output: format!("{}\n", lines.join("\n")),
        duration_ms: Some(duration_ms),
        test_summary: Some(TestSummaryJson {
            passed,
            failed,
            duration_ms,
            cases: reports
                .into_iter()
                .map(|r| TestCaseJson {
                    name: r.name,
                    passed: r.passed,
                    message: r.message,
                })
                .collect(),
            units_checked: unit.hir.unit_aliases.len(),
            states_checked: unit.hir.states.len(),
            systems_checked: unit.hir.systems.len(),
            soa_summary,
        }),
        ..Default::default()
    }
}

fn emit_ir_cmd(filename: &str, source: &str, llvm: bool) -> CommandResponse {
    let unit = match compile_source(filename, source, true) {
        Ok(u) => u,
        Err((output, diagnostics)) => {
            return CommandResponse {
                success: false,
                output,
                diagnostics: Some(diagnostics),
                ..Default::default()
            };
        }
    };
    let body = if llvm {
        emit_llvm_ir(&unit.mir)
    } else {
        unit.mir.format_ir()
    };
    CommandResponse {
        success: true,
        output: format!("{body}\n\n{}\n", unit.mir.format_stats()),
        ..Default::default()
    }
}

fn emit_header_cmd(filename: &str, source: &str) -> CommandResponse {
    let unit = match compile_source(filename, source, true) {
        Ok(u) => u,
        Err((output, diagnostics)) => {
            return CommandResponse {
                success: false,
                output,
                diagnostics: Some(diagnostics),
                ..Default::default()
            };
        }
    };
    CommandResponse {
        success: true,
        output: format!("{}\n", emit_c_header(&unit.mir)),
        ..Default::default()
    }
}

fn emit_rust_cmd(filename: &str, source: &str) -> CommandResponse {
    let unit = match compile_source(filename, source, true) {
        Ok(u) => u,
        Err((output, diagnostics)) => {
            return CommandResponse {
                success: false,
                output,
                diagnostics: Some(diagnostics),
                ..Default::default()
            };
        }
    };
    CommandResponse {
        success: true,
        output: format!("{}\n", emit_rust_module(&unit.mir)),
        ..Default::default()
    }
}

fn run_cmd(
    filename: &str,
    source: &str,
    ticks_in: u64,
    entities_in: usize,
    dt_in: f64,
    fixed64: bool,
    _jit: bool,
) -> CommandResponse {
    let unit = match compile_source(filename, source, true) {
        Ok(u) => u,
        Err((output, diagnostics)) => {
            return CommandResponse {
                success: false,
                output,
                diagnostics: Some(diagnostics),
                ..Default::default()
            };
        }
    };
    let ticks = ticks_in.clamp(1, 100_000);
    let entities = entities_in.clamp(1, 2_000);
    let dt = if dt_in.is_finite() && dt_in > 0.0 {
        dt_in
    } else {
        0.01
    };
    let mode = if fixed64 {
        NumericMode::Fixed64
    } else {
        NumericMode::Float64
    };
    let mode_str = if fixed64 { "Fixed64" } else { "Float64" };

    let mut vm = match DeterministicVm::new(&unit.mir, entities, dt, mode) {
        Ok(v) => v,
        Err(e) => {
            return CommandResponse {
                success: false,
                output: format!("aeroc: {e}\n"),
                ..Default::default()
            };
        }
    };

    let sample_every = (ticks / 140).max(1);
    let empty_fields = Vec::new();
    let fields = unit
        .mir
        .layouts
        .first()
        .map_or(&empty_fields, |l| &l.fields);
    let state_name = unit
        .mir
        .layouts
        .first()
        .map_or("", |l| l.state_name.as_str());
    let is_orbital = state_name.to_lowercase().contains("orbit");
    let is_ascent = state_name.to_lowercase().contains("ascent");
    let has_pos = fields.iter().any(|f| f.name == "pos");
    let has_alt = fields.iter().any(|f| f.name == "altitude");
    let has_quat = fields.iter().any(|f| f.name == "quat");
    let has_mass = fields.iter().any(|f| f.name == "mass");
    let has_rotor = fields.iter().any(|f| f.name == "rotor_speed");
    let has_target_alt = fields.iter().any(|f| f.name == "target_alt");
    let model_kind = if is_orbital {
        "orbit"
    } else if has_quat {
        "rocket"
    } else if has_alt {
        "quadcopter"
    } else {
        "body"
    };
    let target_alt = has_target_alt
        .then(|| vm.read_entity0_scalar("target_alt"))
        .flatten();
    let mu_val = is_orbital.then(|| vm.read_entity0_scalar("mu").unwrap_or(3.986_004_418e14));
    let dry_mass_val = has_quat.then_some(DRY_MASS_KG);
    let integrator_label = match model_kind {
        "orbit" => "Symplectic Euler · Inverse-square gravity (μ = 3.986e14 m³/s²)",
        _ if is_ascent => "Symplectic Euler · Rational ISA drag · Dry-mass cutoff (420 kg)",
        "rocket" => "Symplectic Euler · Flat-Earth g₀ = 9.80665 m/s² · Quadratic drag · Ground clamp",
        "quadcopter" => "Explicit Euler · Vertical PID loop · Setpoint 10.0 m",
        _ => "Explicit Euler · Flat-Earth g₀ = 9.80665 m/s² · Constant thrust",
    };

    let mut history = Vec::new();
    let mut events = Vec::new();
    let mut max_quat_drift = 0.0f64;
    let mut max_q_pa = 0.0f64;
    let mut prev_vx = 0.0f64;
    let mut prev_vy = 0.0f64;
    let mut prev_mass = if has_mass {
        vm.read_entity0_scalar("mass")
    } else {
        None
    };
    let mut prev_r = 0.0f64;
    let mut prev_dr = 0.0f64;
    let mut meco_recorded = false;
    let mut impact_recorded = false;
    let mut meco_t: Option<f64> = None;
    let mut apogee_m = f64::NEG_INFINITY;
    let mut apogee_t = 0.0f64;
    let mut apogee_x = 0.0f64;
    let mut min_alt = f64::INFINITY;
    let mut initial_energy: Option<f64> = None;
    let mut final_energy: Option<f64> = None;

    if let (Some(p0), Some(v0)) = (vm.read_entity0_vec3("pos"), vm.read_entity0_vec3("vel")) {
        prev_vx = v0[0];
        prev_vy = v0[1];
        prev_r = (p0[0] * p0[0] + p0[1] * p0[1] + p0[2] * p0[2]).sqrt();
        let v0sq = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2];
        initial_energy = Some(if let Some(mu) = mu_val {
            0.5 * v0sq - mu / prev_r.max(1.0)
        } else {
            0.5 * v0sq + G0_CONST * p0[1]
        });
    }

    let t0 = Instant::now();
    for t in 0..ticks {
        vm.step_tick();
        let mut q_drift: Option<f64> = None;
        let mut pitch_rad: Option<f64> = None;
        if has_quat {
            if let Some(q) = vm.read_entity0_quat("quat") {
                let norm = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
                let d = (norm - 1.0).abs();
                q_drift = Some(d);
                if d > max_quat_drift {
                    max_quat_drift = d;
                }
                pitch_rad = Some((2.0 * (q[0] * q[3] + q[1] * q[2])).atan2(1.0 - 2.0 * (q[2] * q[2] + q[3] * q[3])));
            }
        }
        let pos_now = has_pos.then(|| vm.read_entity0_vec3("pos")).flatten();
        let vel_now = has_pos.then(|| vm.read_entity0_vec3("vel")).flatten();
        let mass_now = has_mass.then(|| vm.read_entity0_scalar("mass")).flatten();

        if let (Some(p), Some(_v)) = (pos_now, vel_now) {
            if model_kind == "orbit" {
                let r_now = (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt();
                let alt_now = r_now - EARTH_RADIUS_M;
                let dr = r_now - prev_r;
                if alt_now > apogee_m {
                    apogee_m = alt_now;
                    apogee_t = vm.sim_time;
                    apogee_x = p[0];
                }
                if alt_now < min_alt {
                    min_alt = alt_now;
                }
                if t > 2 && prev_dr > 0.0 && dr <= 0.0 && !events.iter().any(|e: &SimEventJson| e.kind == "APOAPSIS") {
                    events.push(SimEventJson {
                        kind: "APOAPSIS".to_string(),
                        label: "Apoapsis".to_string(),
                        t: vm.sim_time,
                        pos_x: p[0],
                        pos_y: p[1],
                        detail: format!("{:.1} km", alt_now / 1000.0),
                    });
                }
                if t > 2 && prev_dr < 0.0 && dr >= 0.0 && !events.iter().any(|e: &SimEventJson| e.kind == "PERIAPSIS") {
                    events.push(SimEventJson {
                        kind: "PERIAPSIS".to_string(),
                        label: "Periapsis".to_string(),
                        t: vm.sim_time,
                        pos_x: p[0],
                        pos_y: p[1],
                        detail: format!("{:.1} km", alt_now / 1000.0),
                    });
                }
                prev_dr = dr;
                prev_r = r_now;
            } else {
                if p[1] > apogee_m {
                    apogee_m = p[1];
                    apogee_t = vm.sim_time;
                    apogee_x = p[0];
                }
                if let (Some(dry), Some(pm), Some(cm)) = (dry_mass_val, prev_mass, mass_now) {
                    if !meco_recorded && pm > dry + 0.05 && cm <= dry + 0.05 && p[1] > 0.01 {
                        meco_recorded = true;
                        meco_t = Some(vm.sim_time);
                        events.push(SimEventJson {
                            kind: "MECO".to_string(),
                            label: "MECO".to_string(),
                            t: vm.sim_time,
                            pos_x: p[0],
                            pos_y: p[1],
                            detail: format!("{:.0} m", p[1]),
                        });
                    }
                }
                if (is_ascent || has_quat) && !impact_recorded && vm.sim_time > 2.0 && p[1] <= 0.01 {
                    impact_recorded = true;
                    events.push(SimEventJson {
                        kind: "IMPACT".to_string(),
                        label: "Touchdown".to_string(),
                        t: vm.sim_time,
                        pos_x: p[0],
                        pos_y: 0.0,
                        detail: format!("{:.2} km", p[0] / 1000.0),
                    });
                }
            }
        }

        if (t % sample_every == 0 || t == ticks - 1) && (has_pos || has_alt) {
            if let Some(p) = pos_now {
                let v = vel_now.unwrap_or([0.0, 0.0, 0.0]);
                let ax = (v[0] - prev_vx) / dt;
                let ay = (v[1] - prev_vy) / dt;
                let v_sq = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
                let speed = v_sq.sqrt();
                let alt_rho = if model_kind == "orbit" {
                    ((p[0] * p[0] + p[1] * p[1]).sqrt() - EARTH_RADIUS_M).max(0.0)
                } else {
                    p[1].max(0.0)
                };
                let q_pa = 0.5 * (1.225 * (-alt_rho / 8500.0).exp()) * v_sq;
                if q_pa > max_q_pa {
                    max_q_pa = q_pa;
                }
                let spec_e = if let Some(mu) = mu_val {
                    0.5 * v_sq - mu / (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt().max(1.0)
                } else {
                    0.5 * v_sq + G0_CONST * p[1]
                };
                final_energy = Some(spec_e);
                let phase = if model_kind == "orbit" {
                    if prev_dr >= 0.0 {
                        "CLIMB TO APO"
                    } else {
                        "FALL TO PERI"
                    }
                } else if has_quat {
                    if p[1] <= 0.01 && vm.sim_time > 2.0 {
                        "TOUCHDOWN"
                    } else if mass_now.zip(dry_mass_val).is_some_and(|(m, d)| m > d + 0.05) {
                        "POWERED BURN"
                    } else if v[1] >= 0.0 {
                        "COAST ASCENT"
                    } else {
                        "DESCENT"
                    }
                } else if v[1] >= 0.0 {
                    "POWERED CLIMB"
                } else {
                    "DESCENT"
                };
                history.push(TelemetrySampleJson {
                    t: vm.sim_time,
                    pos_x: Some(p[0]),
                    pos_y: p[1],
                    vel_x: Some(v[0]),
                    vel_y: v[1],
                    accel_x: Some(ax),
                    accel_y: Some(ay),
                    speed,
                    pitch_rad,
                    mass: mass_now,
                    rotor_speed: None,
                    quat_drift: q_drift,
                    dynamic_pressure_pa: Some(q_pa),
                    specific_energy: Some(spec_e),
                    phase: Some(phase.to_string()),
                });
            } else if let Some(alt) = vm.read_entity0_scalar("altitude") {
                let vz = vm.read_entity0_scalar("vz").unwrap_or(0.0);
                let phase = if target_alt.is_some_and(|ta| (ta - alt).abs() < 0.25) && vz.abs() < 0.2 {
                    "HOLDING"
                } else if vz >= 0.0 {
                    "CLIMB"
                } else {
                    "SETTLING"
                };
                history.push(TelemetrySampleJson {
                    t: vm.sim_time,
                    pos_x: None,
                    pos_y: alt,
                    vel_x: None,
                    vel_y: vz,
                    accel_x: None,
                    accel_y: None,
                    speed: vz.abs(),
                    pitch_rad: None,
                    mass: None,
                    rotor_speed: has_rotor.then(|| vm.read_entity0_scalar("rotor_speed")).flatten(),
                    quat_drift: q_drift,
                    dynamic_pressure_pa: None,
                    specific_energy: None,
                    phase: Some(phase.to_string()),
                });
            }
        }
        if let Some(v) = vel_now {
            prev_vx = v[0];
            prev_vy = v[1];
        }
        if let Some(m) = mass_now {
            prev_mass = Some(m);
        }
    }

    if model_kind != "orbit"
        && model_kind != "quadcopter"
        && apogee_m > 0.0
        && apogee_t > 0.0
        && apogee_t < vm.sim_time - dt * 2.0
    {
        events.push(SimEventJson {
            kind: "APOGEE".to_string(),
            label: "Apogee".to_string(),
            t: apogee_t,
            pos_x: apogee_x,
            pos_y: apogee_m,
            detail: format!("{apogee_m:.0} m"),
        });
    }
    events.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap_or(std::cmp::Ordering::Equal));

    let energy_drift_pct = match (initial_energy, final_energy) {
        (Some(e0), Some(ef)) if e0.abs() > 1e-6 => Some(((ef - e0) / e0.abs()) * 100.0),
        _ => None,
    };

    let elapsed_ms = (t0.elapsed().as_secs_f64() * 1000.0).max(0.001);
    let sha = vm.state_sha256_hex();
    let mut lines = vec![
        format!("engine:   AeroTick Pure-Rust Deterministic VM ({mode_str})"),
        format!("model:    {integrator_label}"),
        format!("ticks:    {}", vm.tick),
        format!("entities: {entities}"),
        format!("sim_t:    {:.6} s", vm.sim_time),
        format!("elapsed:  {elapsed_ms:.3} ms"),
        format!("sha256:   {sha}"),
    ];
    if let Some(p) = vm.read_entity0_vec3("pos") {
        lines.push(format!("pos[0]:   ({:.3}, {:.3}, {:.3}) m", p[0], p[1], p[2]));
    }
    if let Some(v) = vm.read_entity0_vec3("vel") {
        lines.push(format!("vel[0]:   ({:.3}, {:.3}, {:.3}) m/s", v[0], v[1], v[2]));
    }
    if let Some(q) = vm.read_entity0_quat("quat") {
        lines.push(format!("quat[0]:  ({:.6}, {:.6}, {:.6}, {:.6})", q[0], q[1], q[2], q[3]));
        lines.push(format!("q_drift:  {max_quat_drift:.3e} (max |‖q‖ - 1|)"));
    }
    if model_kind == "orbit" && apogee_m.is_finite() && min_alt.is_finite() {
        lines.push(format!(
            "apoapsis: {:.2} km | periapsis: {:.2} km",
            apogee_m / 1000.0,
            min_alt / 1000.0
        ));
    }
    if let Some(mt) = meco_t {
        lines.push(format!("MECO:     t = {mt:.2} s (mass reached {DRY_MASS_KG} kg dry)"));
    }
    if let Some(ed) = energy_drift_pct {
        if model_kind == "orbit" {
            lines.push(format!("ΔE/E0:    {ed:+.4}% (specific orbital energy)"));
        }
    }
    if let Some(alt) = vm.read_entity0_scalar("altitude") {
        if !has_pos {
            lines.push(format!("alt[0]:   {alt:.6} m"));
        }
    }
    if let Some(vz) = vm.read_entity0_scalar("vz") {
        if !has_pos {
            lines.push(format!("vz[0]:    {vz:.6} m/s"));
        }
    }

    CommandResponse {
        success: true,
        output: format!("{}\n", lines.join("\n")),
        duration_ms: Some(elapsed_ms.round() as u64),
        telemetry: Some(TelemetryJson {
            ticks: vm.tick,
            entities,
            dt,
            mode: mode_str.to_string(),
            sha256: sha,
            elapsed_ms,
            model_kind: model_kind.to_string(),
            integrator_label: integrator_label.to_string(),
            earth_radius: is_orbital.then_some(EARTH_RADIUS_M),
            mu: mu_val,
            target_alt,
            dry_mass: dry_mass_val,
            max_quat_drift: has_quat.then_some(max_quat_drift),
            max_dynamic_pressure_pa: has_pos.then_some(max_q_pa),
            apogee_m: apogee_m.is_finite().then_some(apogee_m),
            apogee_t: apogee_m.is_finite().then_some(apogee_t),
            meco_t,
            energy_drift_pct,
            events,
            altitude_history: (history.len() > 1).then_some(history),
        }),
        ..Default::default()
    }
}

fn bench_cmd(filename: &str, source: &str, ticks_in: u64, entities_in: usize, dt_in: f64) -> CommandResponse {
    let unit = match compile_source(filename, source, true) {
        Ok(u) => u,
        Err((output, diagnostics)) => {
            return CommandResponse {
                success: false,
                output,
                diagnostics: Some(diagnostics),
                ..Default::default()
            };
        }
    };
    let ticks = ticks_in.clamp(1, 20_000);
    let entities = entities_in.clamp(1, 2_000);
    let dt = if dt_in.is_finite() && dt_in > 0.0 { dt_in } else { 0.01 };

    let run_mode = |mir: &MirProgram, mode: NumericMode| -> Result<(f64, String), String> {
        let mut vm = DeterministicVm::new(mir, entities, dt, mode).map_err(|e| e.to_string())?;
        let t0 = Instant::now();
        for _ in 0..ticks {
            vm.step_tick();
        }
        Ok((t0.elapsed().as_secs_f64().max(1e-6), vm.state_sha256_hex()))
    };

    let (f64_s, f64_sha) = match run_mode(&unit.mir, NumericMode::Float64) {
        Ok(r) => r,
        Err(e) => return CommandResponse { success: false, output: format!("aeroc: {e}\n"), ..Default::default() },
    };
    let (_, f64_replay) = match run_mode(&unit.mir, NumericMode::Float64) {
        Ok(r) => r,
        Err(e) => return CommandResponse { success: false, output: format!("aeroc: {e}\n"), ..Default::default() },
    };
    let (q32_s, q32_sha) = match run_mode(&unit.mir, NumericMode::Fixed64) {
        Ok(r) => r,
        Err(e) => return CommandResponse { success: false, output: format!("aeroc: {e}\n"), ..Default::default() },
    };

    let exact = f64_sha == f64_replay;
    let total = (ticks as f64) * (entities as f64);
    let mut lines = vec![
        format!("AeroTick Benchmark ({entities} entities x {ticks} ticks)"),
        format!(
            "  Float64 VM     : {:>8.2} ms | {:>7.1} ns/ent-tick | {:>10} ent-ticks/s | {}",
            f64_s * 1000.0,
            (f64_s * 1e9) / total,
            (total / f64_s).round() as u64,
            &f64_sha[..12.min(f64_sha.len())]
        ),
        format!(
            "  Fixed64 Q32.32 : {:>8.2} ms | {:>7.1} ns/ent-tick | {:>10} ent-ticks/s | {}",
            q32_s * 1000.0,
            (q32_s * 1e9) / total,
            (total / q32_s).round() as u64,
            &q32_sha[..12.min(q32_sha.len())]
        ),
        format!("  bit_exact_f64  : {exact}"),
    ];
    for layout in &unit.mir.layouts {
        if layout.total_padding_bytes_per_entity > 0 {
            lines.push(format!(
                "  memory_opt     : {}",
                columnar_savings_summary(layout, entities)
            ));
        }
    }
    CommandResponse {
        success: exact,
        output: format!("{}\n", lines.join("\n")),
        ..Default::default()
    }
}

fn replay_cmd(filename: &str, source: &str, ticks_in: u64, entities_in: usize, dt_in: f64) -> CommandResponse {
    let unit = match compile_source(filename, source, true) {
        Ok(u) => u,
        Err((output, diagnostics)) => {
            return CommandResponse {
                success: false,
                output,
                diagnostics: Some(diagnostics),
                ..Default::default()
            };
        }
    };
    let ticks = ticks_in.clamp(10, 20_000);
    let entities = entities_in.clamp(1, 512);
    let dt = if dt_in.is_finite() && dt_in > 0.0 { dt_in } else { 0.01 };
    let every = (ticks / 10).max(1);
    let t0 = Instant::now();

    let mut vm = match DeterministicVm::new(&unit.mir, entities, dt, NumericMode::Float64) {
        Ok(v) => v,
        Err(e) => return CommandResponse { success: false, output: format!("aeroc: {e}\n"), ..Default::default() },
    };
    let mut checkpoints = Vec::new();
    for t in 0..ticks {
        if t % every == 0 {
            checkpoints.push(vm.save_checkpoint());
        }
        vm.step_tick();
    }
    let final_cp = vm.save_checkpoint();
    let final_blob = final_cp.to_bytes();
    let mid_cp = &checkpoints[checkpoints.len() / 2];
    let decoded = match VmCheckpoint::from_bytes(&mid_cp.to_bytes()) {
        Ok(cp) => cp,
        Err(e) => return CommandResponse { success: false, output: format!("aeroc: {e}\n"), ..Default::default() },
    };
    let remaining = ticks.saturating_sub(decoded.tick);
    if let Err(e) = vm.restore_checkpoint(&decoded) {
        return CommandResponse { success: false, output: format!("aeroc: {e}\n"), ..Default::default() };
    }
    for _ in 0..remaining {
        vm.step_tick();
    }
    let rollback_hash = vm.state_sha256_hex();
    let matched = rollback_hash == final_cp.sha256_hex;
    let duration_ms = t0.elapsed().as_millis().max(1) as u64;
    let lines = [
        format!(
            "Captured {} checkpoints over {ticks} ticks ({entities} entities)",
            checkpoints.len()
        ),
        format!("  final SHA-256:    {}", final_cp.sha256_hex),
        format!("  checkpoint size:  {} bytes (.aeroreplay binary format)", final_blob.len()),
        format!(
            "  rollback tick {} -> {ticks} SHA-256: {rollback_hash} (match={matched})",
            decoded.tick
        ),
    ];
    CommandResponse {
        success: matched,
        output: format!("{}\n", lines.join("\n")),
        duration_ms: Some(duration_ms),
        replay_summary: Some(ReplaySummaryJson {
            ticks,
            entities,
            checkpoints: checkpoints.len(),
            rollback_tick: decoded.tick,
            size_bytes: final_blob.len(),
            final_hash: final_cp.sha256_hex,
            rollback_hash,
            r#match: matched,
            duration_ms,
        }),
        ..Default::default()
    }
}

async fn execute_aero(Json(payload): Json<ExecuteRequest>) -> Json<CommandResponse> {
    let filename = payload
        .filename
        .as_deref()
        .and_then(|f| PathBuf::from(f).file_name().map(|n| n.to_string_lossy().to_string()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "studio_workspace.aero".to_string());
    let ticks = payload.ticks.unwrap_or(1000);
    let entities = payload.entities.unwrap_or(64);
    let dt = payload.dt.unwrap_or(0.01);

    let resp = match payload.command.as_str() {
        "check" => check_cmd(&filename, &payload.code),
        "test" => test_cmd(&filename, &payload.code),
        "emit-ir" => emit_ir_cmd(&filename, &payload.code, payload.llvm),
        "emit-header" => emit_header_cmd(&filename, &payload.code),
        "emit-rust" => emit_rust_cmd(&filename, &payload.code),
        "run" => run_cmd(&filename, &payload.code, ticks, entities, dt, payload.fixed64, payload.jit),
        "bench" => bench_cmd(&filename, &payload.code, ticks, entities, dt),
        "replay" => replay_cmd(&filename, &payload.code, ticks, entities, dt),
        "fmt" => CommandResponse {
            success: true,
            output: "Formatted source canonically (4-space indentation).\n".to_string(),
            formatted: Some(format_aero_source(&payload.code)),
            ..Default::default()
        },
        other => CommandResponse {
            success: false,
            output: format!("Unsupported command: {other}"),
            ..Default::default()
        },
    };
    Json(resp)
}
