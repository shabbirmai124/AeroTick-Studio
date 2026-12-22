import { performance } from "node:perf_hooks";
import { emitCHeader, emitRustModule } from "./abi.js";
import { emitLlvmIr } from "./codegenLlvm.js";
import { lex } from "./lexer.js";
import {
  cacheLines64b,
  cacheLineUtilPct,
  columnarSavingsSummary,
  formatMirIr,
  formatMirStats,
  lowerToMir,
  MirProgram,
} from "./mir.js";
import { parse } from "./parser.js";
import { analyze, formatDim, formatType, HirProgram } from "./sema.js";
import { Diagnostic, renderDiagnostic, StructuredDiagnostic, toStructuredDiagnostic } from "./span.js";
import { checkpointFromBytes, checkpointToBytes, DeterministicVm, NumericMode, runMirTests } from "./vm.js";

export interface CompiledUnit {
  hir: HirProgram;
  mir: MirProgram;
  warnings: Diagnostic[];
}

export interface CommandResult {
  success: boolean;
  output: string;
  formatted?: string;
  diagnostics?: StructuredDiagnostic[];
  telemetry?: {
    ticks: number;
    entities: number;
    dt: number;
    mode: string;
    sha256: string;
    elapsedMs: number;
    modelKind?: "rocket" | "quadcopter" | "body";
    targetAlt?: number;
    maxQuatDrift?: number;
    altitudeHistory?: Array<{
      t: number;
      posX?: number;
      posY: number;
      velX?: number;
      velY: number;
      speed: number;
      pitchRad?: number;
      mass?: number;
      rotorSpeed?: number;
      quatDrift?: number;
    }>;
  };
}

function formatDiagnostics(filename: string, source: string, diags: Diagnostic[]): string {
  return diags.map((d) => renderDiagnostic(d, filename, source)).join("");
}

function compileSource(
  filename: string,
  source: string,
  optimize = true,
): { ok: true; unit: CompiledUnit } | { ok: false; error: string; diagnostics: StructuredDiagnostic[] } {
  const lexRes = lex(source);
  const parseRes = parse(lexRes.tokens, source.length);
  const diags: Diagnostic[] = [...lexRes.diagnostics, ...parseRes.diagnostics];
  const semaRes = analyze(parseRes.program);
  diags.push(...semaRes.diagnostics);

  const hasErrors = diags.some((d) => d.severity === "error");
  if (hasErrors) {
    return {
      ok: false,
      error: formatDiagnostics(filename, source, diags),
      diagnostics: diags.map((d) => toStructuredDiagnostic(d, filename, source)),
    };
  }
  const mir = lowerToMir(semaRes.hir, optimize);
  return {
    ok: true,
    unit: {
      hir: semaRes.hir,
      mir,
      warnings: diags.filter((d) => d.severity === "warning"),
    },
  };
}

export function formatAeroSource(source: string): string {
  const out: string[] = [];
  let indent = 0;
  for (const rawLine of source.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === "") {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    if (trimmed.startsWith("}") || trimmed.startsWith(")")) {
      indent = Math.max(0, indent - 1);
    }
    out.push(`${"    ".repeat(indent)}${trimmed}`);
    if (trimmed.endsWith("{") || trimmed.endsWith("(")) {
      indent++;
    }
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}

export function checkSource(filename: string, source: string): CommandResult {
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) return { success: false, output: compiled.error, diagnostics: compiled.diagnostics };
  const { hir, mir, warnings } = compiled.unit;
  const lines = [`Checked '${filename}' — 0 errors, ${warnings.length} warning(s).`];
  for (const ua of hir.unitAliases) {
    lines.push(`  unit ${ua.name} = ${formatDim(ua.dim)} (scale ${ua.scale})`);
  }
  for (const c of hir.consts) {
    lines.push(`  const ${c.name}: ${formatType(c.ty)}`);
  }
  for (const st of hir.states) {
    lines.push(`  state ${st.name} (${st.fields.length} fields)`);
  }
  for (const fn of hir.functions) {
    lines.push(`  pure fn ${fn.name} -> ${formatType(fn.returnType)}`);
  }
  for (const sys of hir.systems) {
    lines.push(`  system ${sys.name}(${sys.dtParam}: s) [step(${sys.stateName}) -> ${sys.nextName}]`);
  }
  for (const t of hir.tests) {
    lines.push(`  test "${t.name}"`);
  }
  for (const b of hir.topBindings) {
    lines.push(`  let ${b.name}: ${formatType(b.ty)}`);
  }
  for (const layout of mir.layouts) {
    lines.push(
      `  soa ${layout.stateName} => ${layout.totalBytesPerEntity} bytes/entity (${layout.totalPaddingBytesPerEntity} B pad, ${cacheLines64b(layout)}x64B lines, ${cacheLineUtilPct(layout).toFixed(1)}% util)`,
    );
    if (layout.totalPaddingBytesPerEntity > 0) {
      lines.push(`  opt ${layout.stateName} => ${columnarSavingsSummary(layout, 64)}`);
    }
  }
  if (warnings.length > 0) {
    lines.push("", formatDiagnostics(filename, source, warnings));
  }
  return { success: true, output: lines.join("\n") + "\n" };
}

export function testSource(filename: string, source: string): CommandResult {
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) return { success: false, output: compiled.error, diagnostics: compiled.diagnostics };
  const reports = runMirTests(compiled.unit.mir);
  let failed = 0;
  const lines: string[] = [];
  for (const r of reports) {
    if (r.passed) lines.push(`  [PASS] ${r.name}`);
    else {
      failed++;
      lines.push(`  [FAIL] ${r.name}: ${r.message ?? "failed"}`);
    }
  }
  lines.push(`test result: ${reports.length - failed} passed, ${failed} failed`);
  return { success: failed === 0, output: lines.join("\n") + "\n" };
}

export function emitIrCommand(filename: string, source: string, llvm: boolean): CommandResult {
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) return { success: false, output: compiled.error, diagnostics: compiled.diagnostics };
  const { mir } = compiled.unit;
  const body = llvm ? emitLlvmIr(mir) : formatMirIr(mir);
  const output = `${body}\n\n${formatMirStats(mir)}\n`;
  return { success: true, output };
}

export function emitHeaderCommand(filename: string, source: string): CommandResult {
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) return { success: false, output: compiled.error, diagnostics: compiled.diagnostics };
  return { success: true, output: emitCHeader(compiled.unit.mir) + "\n" };
}

export function emitRustCommand(filename: string, source: string): CommandResult {
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) return { success: false, output: compiled.error, diagnostics: compiled.diagnostics };
  return { success: true, output: emitRustModule(compiled.unit.mir) + "\n" };
}

export function runCommand(
  filename: string,
  source: string,
  opts: { ticks: number; entities: number; dt: number; fixed64: boolean; jit: boolean },
): CommandResult {
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) return { success: false, output: compiled.error, diagnostics: compiled.diagnostics };
  const ticks = Math.max(1, Math.min(50_000, Math.trunc(opts.ticks || 1000)));
  const entities = Math.max(1, Math.min(2_000, Math.trunc(opts.entities || 1)));
  const dt = Number.isFinite(opts.dt) && opts.dt > 0 ? opts.dt : 0.01;
  const mode: NumericMode = opts.fixed64 ? "Fixed64" : "Float64";

  try {
    const vm = new DeterministicVm(compiled.unit.mir, entities, dt, mode);
    const sampleEvery = Math.max(1, Math.floor(ticks / 80));
    const fields = compiled.unit.mir.layouts[0]?.fields ?? [];
    const hasPos = fields.some((f) => f.name === "pos");
    const hasAlt = fields.some((f) => f.name === "altitude");
    const hasQuat = fields.some((f) => f.name === "quat");
    const hasMass = fields.some((f) => f.name === "mass");
    const hasRotor = fields.some((f) => f.name === "rotor_speed");
    const hasTargetAlt = fields.some((f) => f.name === "target_alt");
    const modelKind: "rocket" | "quadcopter" | "body" = hasQuat
      ? "rocket"
      : hasAlt
        ? "quadcopter"
        : "body";
    const targetAlt = hasTargetAlt ? vm.readEntity0Scalar("target_alt") : undefined;

    const history: Array<{
      t: number;
      posX?: number;
      posY: number;
      velX?: number;
      velY: number;
      speed: number;
      pitchRad?: number;
      mass?: number;
      rotorSpeed?: number;
      quatDrift?: number;
    }> = [];
    let maxQuatDrift = 0;
    const start = performance.now();

    for (let t = 0; t < ticks; t++) {
      vm.stepTick();
      let qDrift: number | undefined;
      let pitchRad: number | undefined;
      if (hasQuat) {
        const q = vm.readEntity0Quat("quat");
        if (q) {
          const norm = Math.sqrt(q[0] ** 2 + q[1] ** 2 + q[2] ** 2 + q[3] ** 2);
          qDrift = Math.abs(norm - 1.0);
          if (qDrift > maxQuatDrift) maxQuatDrift = qDrift;
          // Planar pitch/roll angle around Z axis from quaternion (w, x, y, z)
          pitchRad = Math.atan2(2 * (q[0] * q[3] + q[1] * q[2]), 1 - 2 * (q[2] * q[2] + q[3] * q[3]));
        }
      }
      if ((t % sampleEvery === 0 || t === ticks - 1) && (hasPos || hasAlt)) {
        const pos = vm.readEntity0Vec3("pos");
        const vel = vm.readEntity0Vec3("vel");
        const alt = vm.readEntity0Scalar("altitude");
        const vz = vm.readEntity0Scalar("vz");
        const mass = hasMass ? vm.readEntity0Scalar("mass") : undefined;
        const rotorSpeed = hasRotor ? vm.readEntity0Scalar("rotor_speed") : undefined;
        if (pos) {
          const speed = vel ? Math.sqrt(vel[0] ** 2 + vel[1] ** 2 + vel[2] ** 2) : 0;
          history.push({
            t: vm.simTime,
            posX: pos[0],
            posY: pos[1],
            velX: vel ? vel[0] : 0,
            velY: vel ? vel[1] : 0,
            speed,
            pitchRad,
            mass,
            quatDrift: qDrift,
          });
        } else if (alt !== undefined) {
          history.push({
            t: vm.simTime,
            posY: alt,
            velY: vz ?? 0,
            speed: Math.abs(vz ?? 0),
            rotorSpeed,
            quatDrift: qDrift,
          });
        }
      }
    }
    const elapsedMs = Math.max(0.001, performance.now() - start);
    const sha = vm.stateSha256Hex();
    const lines = [
      `engine:   AeroTick Deterministic VM (${mode}${opts.jit ? "; native Cranelift JIT requires local Rust toolchain" : ""})`,
      `ticks:    ${vm.tick}`,
      `entities: ${entities}`,
      `sim_t:    ${vm.simTime.toFixed(6)} s`,
      `elapsed:  ${elapsedMs.toFixed(3)} ms`,
      `sha256:   ${sha}`,
    ];
    const pos = vm.readEntity0Vec3("pos");
    if (pos) lines.push(`pos[0]:   (${pos[0].toFixed(6)}, ${pos[1].toFixed(6)}, ${pos[2].toFixed(6)}) m`);
    const vel = vm.readEntity0Vec3("vel");
    if (vel) lines.push(`vel[0]:   (${vel[0].toFixed(6)}, ${vel[1].toFixed(6)}, ${vel[2].toFixed(6)}) m/s`);
    const q = vm.readEntity0Quat("quat");
    if (q) {
      lines.push(`quat[0]:  (${q[0].toFixed(6)}, ${q[1].toFixed(6)}, ${q[2].toFixed(6)}, ${q[3].toFixed(6)})`);
      lines.push(`q_drift:  ${maxQuatDrift.toExponential(3)} (max |‖q‖ - 1|)`);
    }
    const alt = vm.readEntity0Scalar("altitude");
    if (alt !== undefined && !pos) lines.push(`alt[0]:   ${alt.toFixed(6)} m`);
    const vz = vm.readEntity0Scalar("vz");
    if (vz !== undefined && !vel) lines.push(`vz[0]:    ${vz.toFixed(6)} m/s`);

    return {
      success: true,
      output: lines.join("\n") + "\n",
      telemetry: {
        ticks: vm.tick,
        entities,
        dt,
        mode,
        sha256: sha,
        elapsedMs,
        modelKind,
        targetAlt,
        maxQuatDrift: hasQuat ? maxQuatDrift : undefined,
        altitudeHistory: history.length > 1 ? history : undefined,
      },
    };
  } catch (err) {
    return { success: false, output: `aeroc: ${(err as Error).message}\n` };
  }
}

export function benchCommand(
  filename: string,
  source: string,
  opts: { ticks: number; entities: number; dt: number },
): CommandResult {
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) return { success: false, output: compiled.error, diagnostics: compiled.diagnostics };
  const ticks = Math.max(1, Math.min(20_000, Math.trunc(opts.ticks || 1000)));
  const entities = Math.max(1, Math.min(2_000, Math.trunc(opts.entities || 64)));
  const dt = Number.isFinite(opts.dt) && opts.dt > 0 ? opts.dt : 0.01;

  const runMode = (mode: NumericMode) => {
    const vm = new DeterministicVm(compiled.unit.mir, entities, dt, mode);
    const t0 = performance.now();
    for (let i = 0; i < ticks; i++) vm.stepTick();
    const elapsedS = Math.max(1e-6, (performance.now() - t0) / 1000);
    return { elapsedS, sha: vm.stateSha256Hex() };
  };

  try {
    const f64 = runMode("Float64");
    const f64Replay = runMode("Float64");
    const q32 = runMode("Fixed64");
    const exact = f64.sha === f64Replay.sha;
    const f64Ns = (f64.elapsedS * 1e9) / (ticks * entities);
    const q32Ns = (q32.elapsedS * 1e9) / (ticks * entities);
    const lines = [
      `AeroTick Benchmark (${entities} entities x ${ticks} ticks)`,
      `  Float64 VM     : ${(f64.elapsedS * 1000).toFixed(2).padStart(8)} ms | ${f64Ns.toFixed(1).padStart(7)} ns/ent-tick | ${Math.round((ticks * entities) / f64.elapsedS).toString().padStart(10)} ent-ticks/s | ${f64.sha.slice(0, 12)}`,
      `  Fixed64 Q32.32 : ${(q32.elapsedS * 1000).toFixed(2).padStart(8)} ms | ${q32Ns.toFixed(1).padStart(7)} ns/ent-tick | ${Math.round((ticks * entities) / q32.elapsedS).toString().padStart(10)} ent-ticks/s | ${q32.sha.slice(0, 12)}`,
      `  bit_exact_f64  : ${exact}`,
    ];
    for (const layout of compiled.unit.mir.layouts) {
      if (layout.totalPaddingBytesPerEntity > 0) {
        lines.push(`  memory_opt     : ${columnarSavingsSummary(layout, entities)}`);
      }
    }
    lines.push(
      "",
      "Note: Native Cranelift JIT & Rayon Swarm execute in the local Rust binary (`crates/aerotick-web`).",
    );
    return { success: exact, output: lines.join("\n") + "\n" };
  } catch (err) {
    return { success: false, output: `aeroc: ${(err as Error).message}\n` };
  }
}

export function replayCommand(
  filename: string,
  source: string,
  opts: { ticks: number; entities: number; dt: number },
): CommandResult {
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) return { success: false, output: compiled.error, diagnostics: compiled.diagnostics };
  const ticks = Math.max(10, Math.min(20_000, Math.trunc(opts.ticks || 1000)));
  const entities = Math.max(1, Math.min(512, Math.trunc(opts.entities || 64)));
  const dt = Number.isFinite(opts.dt) && opts.dt > 0 ? opts.dt : 0.01;
  const every = Math.max(1, Math.floor(ticks / 10));

  try {
    const vm = new DeterministicVm(compiled.unit.mir, entities, dt, "Float64");
    const checkpoints = [];
    for (let t = 0; t < ticks; t++) {
      if (t % every === 0) checkpoints.push(vm.saveCheckpoint());
      vm.stepTick();
    }
    const finalCp = vm.saveCheckpoint();
    const finalBlob = checkpointToBytes(finalCp);
    const midCp = checkpoints[Math.floor(checkpoints.length / 2)];
    const midBytes = checkpointToBytes(midCp);
    const decoded = checkpointFromBytes(midBytes);
    const remaining = Math.max(0, ticks - decoded.tick);
    vm.restoreCheckpoint(decoded);
    for (let t = 0; t < remaining; t++) vm.stepTick();
    const rollbackHash = vm.stateSha256Hex();
    const match = rollbackHash === finalCp.sha256Hex;

    const lines = [
      `Captured ${checkpoints.length} checkpoints over ${ticks} ticks (${entities} entities)`,
      `  final SHA-256:    ${finalCp.sha256Hex}`,
      `  checkpoint size:  ${finalBlob.length} bytes (.aeroreplay binary format)`,
      `  rollback tick ${decoded.tick} -> ${ticks} SHA-256: ${rollbackHash} (match=${match})`,
    ];
    return { success: match, output: lines.join("\n") + "\n" };
  } catch (err) {
    return { success: false, output: `aeroc: ${(err as Error).message}\n` };
  }
}

export function fmtCommand(source: string): CommandResult {
  const formatted = formatAeroSource(source);
  return {
    success: true,
    output: "Formatted source canonically (4-space indentation).\n",
    formatted,
  };
}
