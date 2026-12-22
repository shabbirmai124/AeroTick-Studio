use axum::{
    Router,
    extract::Json,
    response::Html,
    routing::{get, post},
};
use maud::{DOCTYPE, Markup, PreEscaped, html};
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

static REQ_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Deserialize)]
struct RunRequest {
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

#[derive(Serialize)]
struct RunResponse {
    success: bool,
    output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    formatted: Option<String>,
}

#[derive(Deserialize)]
struct LoadExampleRequest {
    filename: String,
}

#[tokio::main]
async fn main() {
    println!("Building aeroc compiler...");
    let _ = Command::new("cargo")
        .args(["build", "-p", "aeroc"])
        .status();

    let app = Router::new()
        .route("/", get(index_page))
        .route("/api/execute", post(execute_aero))
        .route("/api/example", post(load_example));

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
    println!("AeroTick Studio Web UI running at http://{addr}");
    if let Err(e) = axum::serve(listener, app).await {
        eprintln!("aerotick-web: server error: {e}");
    }
}

async fn load_example(Json(payload): Json<LoadExampleRequest>) -> Json<RunResponse> {
    let safe_name = PathBuf::from(&payload.filename)
        .file_name()
        .map(|f| f.to_string_lossy().to_string())
        .unwrap_or_default();

    if safe_name.is_empty() || !safe_name.ends_with(".aero") {
        return Json(RunResponse {
            success: false,
            output: "Invalid example filename.".to_string(),
            formatted: None,
        });
    }

    let path = Path::new("examples").join(&safe_name);
    match fs::read_to_string(&path) {
        Ok(content) => Json(RunResponse {
            success: true,
            output: content,
            formatted: None,
        }),
        Err(e) => Json(RunResponse {
            success: false,
            output: format!("Failed to load {}: {e}", path.display()),
            formatted: None,
        }),
    }
}

async fn execute_aero(Json(payload): Json<RunRequest>) -> Json<RunResponse> {
    let allowed = [
        "check",
        "test",
        "run",
        "bench",
        "emit-ir",
        "emit-header",
        "replay",
        "fmt",
    ];
    if !allowed.contains(&payload.command.as_str()) {
        return Json(RunResponse {
            success: false,
            output: format!("Unsupported command: {}", payload.command),
            formatted: None,
        });
    }

    let id = REQ_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp_path = env::temp_dir().join(format!("aerotick_studio_{}_{}_{}.aero", std::process::id(), nanos, id));
    if let Err(e) = fs::write(&temp_path, &payload.code) {
        return Json(RunResponse {
            success: false,
            output: format!("File write error: {e}"),
            formatted: None,
        });
    }

    let mut args: Vec<String> = vec![payload.command.clone()];
    let ticks = payload.ticks.unwrap_or(1000).clamp(1, 1_000_000);
    let entities = payload.entities.unwrap_or(64).clamp(1, 100_000);
    let dt = payload
        .dt
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(0.01);

    match payload.command.as_str() {
        "run" => {
            if payload.jit {
                args.push("--jit".to_string());
            } else if payload.fixed64 {
                args.push("--mode".to_string());
                args.push("fixed64".to_string());
            }
            args.extend([
                "--ticks".to_string(),
                ticks.to_string(),
                "--entities".to_string(),
                entities.to_string(),
                "--dt".to_string(),
                dt.to_string(),
            ]);
        }
        "bench" => {
            if payload.jit {
                args.push("--jit".to_string());
            }
            args.extend([
                "--ticks".to_string(),
                ticks.to_string(),
                "--entities".to_string(),
                entities.to_string(),
                "--dt".to_string(),
                dt.to_string(),
            ]);
        }
        "emit-ir" => {
            args.push("--opt".to_string());
            args.push("--stats".to_string());
            if payload.llvm {
                args.push("--llvm".to_string());
            }
        }
        "replay" => {
            let every = (ticks / 10).max(1);
            args.extend([
                "--ticks".to_string(),
                ticks.to_string(),
                "--entities".to_string(),
                entities.to_string(),
                "--dt".to_string(),
                dt.to_string(),
                "--checkpoint-every".to_string(),
                every.to_string(),
                "--verify-rollback".to_string(),
            ]);
        }
        "fmt" => {
            args.push("--write".to_string());
        }
        _ => {}
    }
    args.push(temp_path.to_string_lossy().to_string());

    let output = if Path::new("target/debug/aeroc").exists() {
        Command::new("target/debug/aeroc").args(&args).output()
    } else {
        let mut cargo_args = vec![
            "run".to_string(),
            "-q".to_string(),
            "-p".to_string(),
            "aeroc".to_string(),
            "--".to_string(),
        ];
        cargo_args.extend(args);
        Command::new("cargo").args(&cargo_args).output()
    };

    let formatted = if payload.command == "fmt" {
        fs::read_to_string(&temp_path).ok()
    } else {
        None
    };
    let _ = fs::remove_file(&temp_path);

    match output {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let stderr = String::from_utf8_lossy(&out.stderr);
            let combined = format!("{stdout}{stderr}");
            Json(RunResponse {
                success: out.status.success(),
                output: if combined.trim().is_empty() {
                    "Execution completed with no output.".to_string()
                } else {
                    combined
                },
                formatted,
            })
        }
        Err(e) => Json(RunResponse {
            success: false,
            output: format!("Failed to execute aeroc: {e}"),
            formatted: None,
        }),
    }
}

async fn index_page() -> Html<String> {
    let default_code = fs::read_to_string("examples/rocket_6dof.aero")
        .unwrap_or_else(|_| "// Write your .aero physics simulation here\n".to_string());

    let page: Markup = html! {
        (DOCTYPE)
        html lang="en" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                title { "AeroTick Studio — Deterministic Physics IDE" }
                link rel="preconnect" href="https://fonts.googleapis.com";
                link rel="preconnect" href="https://fonts.gstatic.com" crossorigin;
                link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet";
                style {
                    (PreEscaped(r##"
                    :root {
                        color-scheme: dark;
                        --bg-canvas: #0b0d12;
                        --bg-editor: #0e1117;
                        --bg-console: #0b0e14;
                        --bg-chrome: #10141b;
                        --bg-rail: #0f131a;
                        --bg-surface: #151a23;
                        --bg-surface-hover: #1b222e;
                        --bg-active: #1c2432;
                        --line: rgba(255, 255, 255, 0.075);
                        --line-strong: rgba(255, 255, 255, 0.14);
                        --ink-primary: #e8ecf2;
                        --ink-secondary: #a2adbd;
                        --ink-muted: #6e7b8e;
                        --ink-faint: #4b5565;
                        --accent: #38a3d8;
                        --accent-hover: #4db3e6;
                        --accent-soft: rgba(56, 163, 216, 0.12);
                        --accent-ink: #06131c;
                        --ok: #34d399;
                        --err: #f87171;
                        --tok-kw: #c4b5fd;
                        --tok-type: #6cc4ea;
                        --tok-unit: #5eead4;
                        --tok-num: #e8b86d;
                        --tok-str: #86d3a5;
                        --tok-cmt: #5c677a;
                        --tok-op: #8b97a8;
                        --font-ui: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
                        --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
                    }
                    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
                    html, body {
                        height: 100%;
                        background: var(--bg-canvas);
                        color: var(--ink-primary);
                        font-family: var(--font-ui);
                        font-size: 14px;
                        line-height: 1.45;
                        -webkit-font-smoothing: antialiased;
                    }
                    body { display: flex; flex-direction: column; overflow: hidden; }
                    button, select, input { font-family: inherit; color: inherit; }
                    .topbar {
                        height: 52px;
                        flex-shrink: 0;
                        background: var(--bg-chrome);
                        border-bottom: 1px solid var(--line);
                        padding: 0 20px;
                        display: flex;
                        align-items: center;
                        justify-content: space-between;
                        gap: 32px;
                    }
                    .brand {
                        font-size: 15px;
                        font-weight: 600;
                        letter-spacing: -0.01em;
                        color: #f4f6fa;
                        text-decoration: none;
                        white-space: nowrap;
                        flex-shrink: 0;
                    }
                    .topnav { display: flex; align-items: center; gap: 24px; height: 100%; }
                    .nav-btn {
                        position: relative;
                        height: 100%;
                        background: transparent;
                        border: none;
                        padding: 0 2px;
                        font-size: 13.5px;
                        font-weight: 500;
                        color: var(--ink-secondary);
                        cursor: pointer;
                        white-space: nowrap;
                    }
                    .nav-btn:hover, .nav-btn.is-active { color: #f4f6fa; }
                    .nav-btn.is-active::after {
                        content: "";
                        position: absolute;
                        left: 0; right: 0; bottom: 0;
                        height: 2px;
                        background: var(--accent);
                    }
                    .btn-primary {
                        height: 34px;
                        padding: 0 16px;
                        background: var(--accent);
                        color: var(--accent-ink);
                        border: 1px solid transparent;
                        border-radius: 5px;
                        font-size: 13px;
                        font-weight: 600;
                        cursor: pointer;
                        white-space: nowrap;
                    }
                    .btn-primary:hover { background: var(--accent-hover); }
                    .shell {
                        flex: 1;
                        min-height: 0;
                        display: grid;
                        grid-template-columns: 236px minmax(0, 1fr);
                    }
                    .sidebar {
                        background: var(--bg-rail);
                        border-right: 1px solid var(--line);
                        display: flex;
                        flex-direction: column;
                        overflow-y: auto;
                    }
                    .rail-section { padding: 18px 16px; border-bottom: 1px solid var(--line); }
                    .rail-section:last-child { border-bottom: none; }
                    .rail-title { font-size: 12px; font-weight: 600; color: var(--ink-muted); margin-bottom: 10px; }
                    .file-list, .tool-list { display: flex; flex-direction: column; gap: 2px; }
                    .file-item {
                        width: 100%;
                        background: transparent;
                        border: none;
                        border-radius: 5px;
                        padding: 8px 10px;
                        text-align: left;
                        cursor: pointer;
                        display: flex;
                        flex-direction: column;
                        gap: 2px;
                    }
                    .file-item:hover { background: var(--bg-surface); }
                    .file-item.is-active { background: var(--accent-soft); }
                    .file-name { font-family: var(--font-mono); font-size: 12.25px; font-weight: 500; }
                    .file-item.is-active .file-name { color: #7ed0f6; }
                    .file-desc { font-size: 11.5px; color: var(--ink-muted); }
                    .param-stack { display: flex; flex-direction: column; gap: 11px; }
                    .field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--ink-secondary); }
                    .param-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
                    .check-row { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--ink-secondary); cursor: pointer; }
                    .check-row input { accent-color: var(--accent); }
                    .num-input {
                        height: 32px;
                        width: 100%;
                        padding: 0 10px;
                        background: var(--bg-canvas);
                        border: 1px solid var(--line);
                        border-radius: 5px;
                        font-family: var(--font-mono);
                        font-size: 12.5px;
                        font-variant-numeric: tabular-nums;
                    }
                    .num-input:focus { outline: none; border-color: var(--accent); }
                    .tool-btn {
                        width: 100%;
                        height: 33px;
                        padding: 0 10px;
                        background: transparent;
                        border: none;
                        border-radius: 5px;
                        font-size: 13px;
                        font-weight: 500;
                        color: var(--ink-secondary);
                        cursor: pointer;
                        display: flex;
                        align-items: center;
                        justify-content: space-between;
                    }
                    .tool-btn:hover { background: var(--bg-surface); color: var(--ink-primary); }
                    .tool-ext { font-family: var(--font-mono); font-size: 11px; color: var(--ink-faint); }
                    .workspace { display: grid; grid-template-columns: minmax(0, 1.04fr) minmax(0, 0.96fr); min-height: 0; }
                    .pane { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
                    .pane-editor { border-right: 1px solid var(--line); background: var(--bg-editor); }
                    .pane-output { background: var(--bg-console); }
                    .pane-bar {
                        height: 42px;
                        flex-shrink: 0;
                        padding: 0 16px;
                        background: var(--bg-chrome);
                        border-bottom: 1px solid var(--line);
                        display: flex;
                        align-items: center;
                        justify-content: space-between;
                        font-size: 13px;
                        font-weight: 500;
                    }
                    .pane-filename { font-family: var(--font-mono); font-size: 12.5px; }
                    .state-ok { color: var(--ok); font-size: 12px; }
                    .state-err { color: var(--err); font-size: 12px; }
                    .state-muted { color: var(--ink-muted); font-size: 12px; }
                    .editor-shell { flex: 1; display: flex; min-height: 0; overflow: hidden; }
                    .gutter {
                        width: 50px;
                        flex-shrink: 0;
                        padding: 18px 12px 24px 0;
                        background: #0c0f15;
                        border-right: 1px solid rgba(255, 255, 255, 0.05);
                        font-family: var(--font-mono);
                        font-size: 13px;
                        line-height: 1.65;
                        color: var(--ink-faint);
                        text-align: right;
                        user-select: none;
                        overflow: hidden;
                        white-space: pre;
                        font-variant-numeric: tabular-nums;
                    }
                    .code-stage { position: relative; flex: 1; min-width: 0; min-height: 0; }
                    .code-layer, .code-input {
                        position: absolute;
                        inset: 0;
                        width: 100%;
                        height: 100%;
                        padding: 18px 24px 40px 20px;
                        font-family: var(--font-mono);
                        font-size: 13px;
                        line-height: 1.65;
                        tab-size: 4;
                        white-space: pre;
                        border: none;
                        background: transparent;
                        overflow: auto;
                    }
                    .code-layer { pointer-events: none; color: #d7dee8; }
                    .code-input { color: transparent; caret-color: var(--accent); resize: none; outline: none; -webkit-text-fill-color: transparent; }
                    .code-input::selection { background: rgba(56, 163, 216, 0.28); }
                    .tk-kw { color: var(--tok-kw); font-weight: 500; }
                    .tk-type { color: var(--tok-type); }
                    .tk-unit { color: var(--tok-unit); }
                    .tk-num { color: var(--tok-num); }
                    .tk-str { color: var(--tok-str); }
                    .tk-cmt { color: var(--tok-cmt); font-style: italic; }
                    .tk-op { color: var(--tok-op); }
                    pre.console {
                        flex: 1;
                        padding: 18px 20px;
                        font-family: var(--font-mono);
                        font-size: 12.75px;
                        line-height: 1.68;
                        color: #ced6e2;
                        overflow: auto;
                        white-space: pre-wrap;
                        font-variant-numeric: tabular-nums;
                    }
                    .error-text { color: var(--err); }
                    @media (max-width: 960px) {
                        .shell { grid-template-columns: 1fr; }
                        .sidebar { display: none; }
                        .workspace { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; }
                        .pane-editor { border-right: none; border-bottom: 1px solid var(--line); }
                    }
                    "##))
                }
            }
            body {
                header class="topbar" {
                    a class="brand" href="/" { "AeroTick Studio" }
                    nav class="topnav" {
                        button type="button" class="nav-btn is-active" onclick="runAction('check', this)" { "Check Units" }
                        button type="button" class="nav-btn" onclick="runAction('test', this)" { "Test Suite" }
                        button type="button" class="nav-btn" onclick="runAction('bench', this)" { "Benchmark" }
                        button type="button" class="nav-btn" onclick="runAction('replay', this)" { "Replay" }
                    }
                    button type="button" class="btn-primary" onclick="runAction('run')" { "Run Simulation" }
                }
                div class="shell" {
                    aside class="sidebar" {
                        section class="rail-section" {
                            h2 class="rail-title" { "Examples" }
                            div class="file-list" {
                                button type="button" class="file-item is-active" data-file="rocket_6dof.aero" onclick="loadExample('rocket_6dof.aero')" {
                                    span class="file-name" { "rocket_6dof.aero" }
                                    span class="file-desc" { "6-DoF ascent and drag" }
                                }
                                button type="button" class="file-item" data-file="quadcopter_pid.aero" onclick="loadExample('quadcopter_pid.aero')" {
                                    span class="file-name" { "quadcopter_pid.aero" }
                                    span class="file-desc" { "Hover PID controller" }
                                }
                                button type="button" class="file-item" data-file="reference_body.aero" onclick="loadExample('reference_body.aero')" {
                                    span class="file-name" { "reference_body.aero" }
                                    span class="file-desc" { "SoA layout baseline" }
                                }
                                button type="button" class="file-item" data-file="invalid_physics.aero" onclick="loadExample('invalid_physics.aero')" {
                                    span class="file-name" { "invalid_physics.aero" }
                                    span class="file-desc" { "Dimensional error checks" }
                                }
                            }
                        }
                        section class="rail-section" {
                            h2 class="rail-title" { "Simulation" }
                            div class="param-stack" {
                                label class="check-row" {
                                    input type="checkbox" id="jitCheck";
                                    "Cranelift JIT"
                                }
                                label class="check-row" {
                                    input type="checkbox" id="fixedCheck";
                                    "Q32.32 Fixed64"
                                }
                                div class="param-row" {
                                    label class="field" {
                                        "Ticks"
                                        input class="num-input" type="number" id="ticksInput" value="1000" min="1" max="1000000";
                                    }
                                    label class="field" {
                                        "Entities"
                                        input class="num-input" type="number" id="entitiesInput" value="64" min="1" max="100000";
                                    }
                                }
                                label class="field" {
                                    "Time step (s)"
                                    input class="num-input" type="number" id="dtInput" value="0.01" step="0.001" min="0.0001";
                                }
                            }
                        }
                        section class="rail-section" {
                            h2 class="rail-title" { "Outputs & Tools" }
                            div class="tool-list" {
                                button type="button" class="tool-btn" onclick="runAction('emit-ir')" {
                                    span { "Inspect MIR" }
                                    span class="tool-ext" { ".mir" }
                                }
                                button type="button" class="tool-btn" onclick="runAction('emit-ir', null, { llvm: true })" {
                                    span { "Emit LLVM IR" }
                                    span class="tool-ext" { ".ll" }
                                }
                                button type="button" class="tool-btn" onclick="runAction('emit-header')" {
                                    span { "Emit C11 Header" }
                                    span class="tool-ext" { ".h" }
                                }
                                button type="button" class="tool-btn" onclick="runAction('fmt')" {
                                    span { "Format Source" }
                                    span class="tool-ext" { ".aero" }
                                }
                            }
                        }
                    }
                    main class="workspace" {
                        section class="pane pane-editor" {
                            div class="pane-bar" {
                                span class="pane-filename" id="fileBadge" { "rocket_6dof.aero" }
                                span class="state-muted" { "AeroTick DSL" }
                            }
                            div class="editor-shell" {
                                div class="gutter" id="lineGutter" { "1" }
                                div class="code-stage" {
                                    pre class="code-layer" id="highlightLayer" aria-hidden="true" {}
                                    textarea class="code-input" id="codeEditor" spellcheck="false" { (default_code) }
                                }
                            }
                        }
                        section class="pane pane-output" {
                            div class="pane-bar" {
                                span { "Output" }
                                span class="state-muted" id="statusBadge" { "Ready" }
                            }
                            pre class="console" id="outputConsole" { "Select a compiler action or run a simulation to inspect SI dimensional checks, SoA layouts, IR output, and deterministic state hashes." }
                        }
                    }
                }
                script {
                    (PreEscaped(r##"
                    const editor = document.getElementById('codeEditor');
                    const layer = document.getElementById('highlightLayer');
                    const gutter = document.getElementById('lineGutter');
                    const esc = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
                    const TOK = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|\b(?:unit|const|fn|pure|state|system|step|let|mut|return|if|else|for|in|while|test|assert|assert_eq|assert_near|true|false|soa|import|struct|type)\b|\b(?:Vec3|Vec2|Vec4|Quat|Mat3|Mat4|Scalar|f64|f32|i64|i32|bool|usize)\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b(?:kg|km|cm|mm|ms|rad|deg|rpm|kN|MPa|bar|atm|Hz|g0|kn|ft|in|mol|cd|Pa|m|s|g|A|K|N|J|W)\b|[=+\-*/<>!&|]+/g;
                    const KW = new Set(['unit','const','fn','pure','state','system','step','let','mut','return','if','else','for','in','while','test','assert','assert_eq','assert_near','true','false','soa','import','struct','type']);
                    const TY = new Set(['Vec3','Vec2','Vec4','Quat','Mat3','Mat4','Scalar','f64','f32','i64','i32','bool','usize']);
                    const UN = new Set(['kg','km','cm','mm','ms','rad','deg','rpm','kN','MPa','bar','atm','Hz','g0','kn','ft','in','mol','cd','Pa','m','s','g','A','K','N','J','W']);
                    function paint() {
                        const code = editor.value;
                        let out = '', last = 0, m;
                        TOK.lastIndex = 0;
                        while ((m = TOK.exec(code)) !== null) {
                            if (m.index > last) out += esc(code.slice(last, m.index));
                            const t = m[0], e = esc(t);
                            if (t.startsWith('//') || t.startsWith('/*')) out += '<span class="tk-cmt">' + e + '</span>';
                            else if (t.startsWith('"')) out += '<span class="tk-str">' + e + '</span>';
                            else if (KW.has(t)) out += '<span class="tk-kw">' + e + '</span>';
                            else if (TY.has(t)) out += '<span class="tk-type">' + e + '</span>';
                            else if (UN.has(t)) out += '<span class="tk-unit">' + e + '</span>';
                            else if (/^\d/.test(t)) out += '<span class="tk-num">' + e + '</span>';
                            else out += '<span class="tk-op">' + e + '</span>';
                            last = m.index + t.length;
                        }
                        if (last < code.length) out += esc(code.slice(last));
                        if (code.endsWith('\n')) out += '\n';
                        layer.innerHTML = out;
                        const n = code.split('\n').length;
                        gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
                    }
                    editor.addEventListener('input', paint);
                    editor.addEventListener('scroll', () => {
                        layer.scrollTop = editor.scrollTop;
                        layer.scrollLeft = editor.scrollLeft;
                        gutter.scrollTop = editor.scrollTop;
                    });
                    paint();

                    async function loadExample(filename) {
                        document.getElementById('fileBadge').innerText = filename;
                        document.querySelectorAll('.file-item').forEach(el => {
                            el.classList.toggle('is-active', el.dataset.file === filename);
                        });
                        const res = await fetch('/api/example', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ filename })
                        });
                        const data = await res.json();
                        if (data.success) {
                            editor.value = data.output;
                            paint();
                        }
                    }
                    async function runAction(command, navEl, extra) {
                        if (navEl) {
                            document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('is-active'));
                            navEl.classList.add('is-active');
                        }
                        const code = editor.value;
                        const jit = document.getElementById('jitCheck').checked;
                        const fixed64 = document.getElementById('fixedCheck').checked;
                        const ticks = parseInt(document.getElementById('ticksInput').value, 10) || 1000;
                        const entities = parseInt(document.getElementById('entitiesInput').value, 10) || 64;
                        const dt = parseFloat(document.getElementById('dtInput').value) || 0.01;
                        const consoleEl = document.getElementById('outputConsole');
                        const statusEl = document.getElementById('statusBadge');
                        statusEl.className = 'state-muted';
                        statusEl.innerText = 'Running...';
                        const body = Object.assign({ code, command, jit, fixed64, ticks, entities, dt }, extra || {});
                        const res = await fetch('/api/execute', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(body)
                        });
                        const data = await res.json();
                        if (data.formatted) {
                            editor.value = data.formatted;
                            paint();
                        }
                        statusEl.className = data.success ? 'state-ok' : 'state-err';
                        statusEl.innerText = data.success ? 'Passed' : 'Error';
                        consoleEl.className = data.success ? 'console' : 'console error-text';
                        consoleEl.innerText = data.output;
                    }
                    "##))
                }
            }
        }
    };
    Html(page.into_string())
}
