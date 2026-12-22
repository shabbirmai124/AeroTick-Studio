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

export interface TestSummary {
  passed: number;
  failed: number;
  durationMs: number;
  cases: Array<{ name: string; passed: boolean; message?: string }>;
  unitsChecked: number;
  statesChecked: number;
  systemsChecked: number;
  soaSummary: string[];
}

export interface ReplaySummary {
  ticks: number;
  entities: number;
  checkpoints: number;
  rollbackTick: number;
  sizeBytes: number;
  finalHash: string;
  rollbackHash: string;
  match: boolean;
  durationMs: number;
}

export interface CommandResult {
  success: boolean;
  output: string;
  formatted?: string;
  durationMs?: number;
  diagnostics?: StructuredDiagnostic[];
  testSummary?: TestSummary;
  replaySummary?: ReplaySummary;
  telemetry?: {
    ticks: number;
    entities: number;
    dt: number;
    mode: string;
    sha256: string;
    elapsedMs: number;
    modelKind?: "rocket" | "quadcopter" | "body" | "orbit";
    integratorLabel?: string;
    earthRadius?: number;
    mu?: number;
    targetAlt?: number;
    dryMass?: number;
    maxQuatDrift?: number;
    maxDynamicPressurePa?: number;
    apogeeM?: number;
    apogeeT?: number;
    mecoT?: number;
    energyDriftPct?: number;
    events?: Array<{
      kind: string;
      label: string;
      t: number;
      posX: number;
      posY: number;
      detail: string;
    }>;
    altitudeHistory?: Array<{
      t: number;
      posX?: number;
      posY: number;
      velX?: number;
      velY: number;
      accelX?: number;
      accelY?: number;
      speed: number;
      pitchRad?: number;
      mass?: number;
      rotorSpeed?: number;
      quatDrift?: number;
      dynamicPressurePa?: number;
      specificEnergy?: number;
      phase?: string;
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
  const t0 = performance.now();
  const compiled = compileSource(filename, source, true);
  if (!compiled.ok) {
    return {
      success: false,
      output: compiled.error,
      diagnostics: compiled.diagnostics,
      durationMs: Math.round(performance.now() - t0),
    };
  }
  const { hir, mir } = compiled.unit;
  const reports = runMirTests(mir);
  const durationMs = Math.max(1, Math.round(performance.now() - t0));
  let failed = 0;
  const lines: string[] = [];
  for (const r of reports) {
    if (r.passed) lines.push(`  [PASS] ${r.name}`);
    else {
      failed++;
      lines.push(`  [FAIL] ${r.name}: ${r.message ?? "failed"}`);
    }
  }
  const soaSummary = mir.layouts.map(
    (l) => `${l.stateName}: ${l.totalBytesPerEntity} B/ent (${cacheLineUtilPct(l).toFixed(1)}% line util)`,
  );
  lines.push(`test result: ${reports.length - failed} passed, ${failed} failed (${durationMs} ms)`);
  lines.push(
    `verified: ${hir.unitAliases.length} unit alias(es), ${hir.states.length} state(s), ${hir.systems.length} system(s)`,
  );
  for (const s of soaSummary) lines.push(`  soa ${s}`);
  return {
    success: failed === 0,
    output: lines.join("\n") + "\n",
    durationMs,
    testSummary: {
      passed: reports.length - failed,
      failed,
      durationMs,
      cases: reports.map((r) => ({ name: r.name, passed: r.passed, message: r.message })),
      unitsChecked: hir.unitAliases.length,
      statesChecked: hir.states.length,
      systemsChecked: hir.systems.length,
      soaSummary,
    },
  };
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
  const ticks = Math.max(1, Math.min(100_000, Math.trunc(opts.ticks || 1000)));
  const entities = Math.max(1, Math.min(2_000, Math.trunc(opts.entities || 1)));
  const dt = Number.isFinite(opts.dt) && opts.dt > 0 ? opts.dt : 0.01;
  const mode: NumericMode = opts.fixed64 ? "Fixed64" : "Float64";

  try {
    const vm = new DeterministicVm(compiled.unit.mir, entities, dt, mode);
    const sampleEvery = Math.max(1, Math.floor(ticks / 140));
    const fields = compiled.unit.mir.layouts[0]?.fields ?? [];
    const stateName = compiled.unit.mir.layouts[0]?.stateName ?? "";
    const isOrbital = stateName.toLowerCase().includes("orbit");
    const isAscent = stateName.toLowerCase().includes("ascent");
    const hasPos = fields.some((f) => f.name === "pos");
    const hasAlt = fields.some((f) => f.name === "altitude");
    const hasQuat = fields.some((f) => f.name === "quat");
    const hasMass = fields.some((f) => f.name === "mass");
    const hasRotor = fields.some((f) => f.name === "rotor_speed");
    const hasTargetAlt = fields.some((f) => f.name === "target_alt");
    const modelKind: "rocket" | "quadcopter" | "body" | "orbit" = isOrbital
      ? "orbit"
      : hasQuat
        ? "rocket"
        : hasAlt
          ? "quadcopter"
          : "body";
    const targetAlt = hasTargetAlt ? vm.readEntity0Scalar("target_alt") : undefined;
    const earthRadius = 6_371_000;
    const muVal = isOrbital ? vm.readEntity0Scalar("mu") ?? 3.986_004_418e14 : undefined;
    const dryMassVal = hasQuat ? 420.0 : undefined;
    const G0_CONST = 9.80665;
    const integratorLabel =
      modelKind === "orbit"
        ? "Symplectic Euler · Inverse-square gravity (μ = 3.986e14 m³/s²)"
        : isAscent
          ? "Symplectic Euler · Rational ISA drag · Dry-mass cutoff (420 kg)"
          : modelKind === "rocket"
            ? "Symplectic Euler · Flat-Earth g₀ = 9.80665 m/s² · Quadratic drag · Ground clamp"
            : modelKind === "quadcopter"
              ? "Explicit Euler · Vertical PID loop · Setpoint 10.0 m"
              : "Explicit Euler · Flat-Earth g₀ = 9.80665 m/s² · Constant thrust";

    const history: Array<{
      t: number;
      posX?: number;
      posY: number;
      velX?: number;
      velY: number;
      accelX?: number;
      accelY?: number;
      speed: number;
      pitchRad?: number;
      mass?: number;
      rotorSpeed?: number;
      quatDrift?: number;
      dynamicPressurePa?: number;
      specificEnergy?: number;
      phase?: string;
    }> = [];
    const events: Array<{
      kind: string;
      label: string;
      t: number;
      posX: number;
      posY: number;
      detail: string;
    }> = [];

    let maxQuatDrift = 0;
    let maxDynamicPressurePa = 0;
    let prevVx = 0;
    let prevVy = 0;
    let prevMass: number | undefined;
    let prevR = 0;
    let prevDR = 0;
    let mecoRecorded = false;
    let impactRecorded = false;
    let mecoT: number | undefined;
    let apogeeM = -Infinity;
    let apogeeT = 0;
    let apogeeX = 0;
    let minAlt = Infinity;
    let minAltT = 0;
    let initialEnergy: number | undefined;
    let finalEnergy: number | undefined;

    const pInit = vm.readEntity0Vec3("pos");
    const vInit = vm.readEntity0Vec3("vel");
    if (pInit && vInit) {
      prevVx = vInit[0];
      prevVy = vInit[1];
      prevR = Math.sqrt(pInit[0] ** 2 + pInit[1] ** 2 + pInit[2] ** 2);
      const v0sq = vInit[0] ** 2 + vInit[1] ** 2 + vInit[2] ** 2;
      initialEnergy = isOrbital && muVal ? 0.5 * v0sq - muVal / Math.max(1, prevR) : 0.5 * v0sq + G0_CONST * pInit[1];
    }
    if (hasMass) prevMass = vm.readEntity0Scalar("mass");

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
          pitchRad = Math.atan2(2 * (q[0] * q[3] + q[1] * q[2]), 1 - 2 * (q[2] * q[2] + q[3] * q[3]));
        }
      }

      const posNow = hasPos ? vm.readEntity0Vec3("pos") : undefined;
      const velNow = hasPos ? vm.readEntity0Vec3("vel") : undefined;
      const massNow = hasMass ? vm.readEntity0Scalar("mass") : undefined;

      // Track real physical events on every tick
      if (posNow && velNow) {
        if (modelKind === "orbit" && muVal) {
          const rNow = Math.sqrt(posNow[0] ** 2 + posNow[1] ** 2 + posNow[2] ** 2);
          const altNow = rNow - earthRadius;
          const dR = rNow - prevR;
          if (altNow > apogeeM) { apogeeM = altNow; apogeeT = vm.simTime; apogeeX = posNow[0]; }
          if (altNow < minAlt) { minAlt = altNow; minAltT = vm.simTime; }
          if (t > 2 && prevDR > 0 && dR <= 0 && !events.some((e) => e.kind === "APOAPSIS")) {
            events.push({ kind: "APOAPSIS", label: "Apoapsis", t: vm.simTime, posX: posNow[0], posY: posNow[1], detail: `${(altNow / 1000).toFixed(1)} km` });
          }
          if (t > 2 && prevDR < 0 && dR >= 0 && !events.some((e) => e.kind === "PERIAPSIS")) {
            events.push({ kind: "PERIAPSIS", label: "Periapsis", t: vm.simTime, posX: posNow[0], posY: posNow[1], detail: `${(altNow / 1000).toFixed(1)} km` });
          }
          prevDR = dR;
          prevR = rNow;
        } else {
          if (posNow[1] > apogeeM) {
            apogeeM = posNow[1];
            apogeeT = vm.simTime;
            apogeeX = posNow[0];
          }
          if (hasQuat && dryMassVal !== undefined && !mecoRecorded && prevMass !== undefined && massNow !== undefined && posNow[1] > 0.01) {
            if (prevMass > dryMassVal + 0.05 && massNow <= dryMassVal + 0.05) {
              mecoRecorded = true;
              mecoT = vm.simTime;
              events.push({ kind: "MECO", label: "MECO", t: vm.simTime, posX: posNow[0], posY: posNow[1], detail: `${posNow[1].toFixed(0)} m` });
            }
          }
          if ((isAscent || hasQuat) && !impactRecorded && vm.simTime > 2.0 && posNow[1] <= 0.01) {
            impactRecorded = true;
            events.push({ kind: "IMPACT", label: "Touchdown", t: vm.simTime, posX: posNow[0], posY: 0, detail: `${(posNow[0] / 1000).toFixed(2)} km` });
          }
        }
      }

      if ((t % sampleEvery === 0 || t === ticks - 1) && (hasPos || hasAlt)) {
        const alt = vm.readEntity0Scalar("altitude");
        const vz = vm.readEntity0Scalar("vz");
        const rotorSpeed = hasRotor ? vm.readEntity0Scalar("rotor_speed") : undefined;
        if (posNow) {
          const vx = velNow ? velNow[0] : 0;
          const vy = velNow ? velNow[1] : 0;
          const vz3 = velNow ? velNow[2] : 0;
          const ax = (vx - prevVx) / dt;
          const ay = (vy - prevVy) / dt;
          const speed = Math.sqrt(vx * vx + vy * vy + vz3 * vz3);
          const altForRho = modelKind === "orbit" ? Math.max(0, Math.sqrt(posNow[0] ** 2 + posNow[1] ** 2) - earthRadius) : Math.max(0, posNow[1]);
          const rhoIsa = 1.225 * Math.exp(-altForRho / 8500);
          const qPa = 0.5 * rhoIsa * speed * speed;
          if (qPa > maxDynamicPressurePa) maxDynamicPressurePa = qPa;
          const vSq = vx * vx + vy * vy + vz3 * vz3;
          const specE =
            isOrbital && muVal
              ? 0.5 * vSq - muVal / Math.max(1, Math.sqrt(posNow[0] ** 2 + posNow[1] ** 2 + posNow[2] ** 2))
              : 0.5 * vSq + G0_CONST * posNow[1];
          finalEnergy = specE;
          let phase = "FLIGHT";
          if (modelKind === "orbit") phase = prevDR >= 0 ? "CLIMB TO APO" : "FALL TO PERI";
          else if (hasQuat) {
            if (posNow[1] <= 0.01 && vm.simTime > 2) phase = "TOUCHDOWN";
            else if (massNow !== undefined && dryMassVal !== undefined && massNow > dryMassVal + 0.05) phase = "POWERED BURN";
            else if (vy >= 0) phase = "COAST ASCENT";
            else phase = "DESCENT";
          } else {
            phase = vy >= 0 ? "POWERED CLIMB" : "DESCENT";
          }
          history.push({
            t: vm.simTime,
            posX: posNow[0],
            posY: posNow[1],
            velX: vx,
            velY: vy,
            accelX: ax,
            accelY: ay,
            speed,
            pitchRad,
            mass: massNow,
            quatDrift: qDrift,
            dynamicPressurePa: qPa,
            specificEnergy: specE,
            phase,
          });
        } else if (alt !== undefined) {
          const v = vz ?? 0;
          const phase = targetAlt !== undefined && Math.abs(targetAlt - alt) < 0.25 && Math.abs(v) < 0.2 ? "HOLDING" : v >= 0 ? "CLIMB" : "SETTLING";
          history.push({
            t: vm.simTime,
            posY: alt,
            velY: v,
            speed: Math.abs(v),
            rotorSpeed,
            quatDrift: qDrift,
            phase,
          });
        }
      }
      if (velNow) {
        prevVx = velNow[0];
        prevVy = velNow[1];
      }
      if (massNow !== undefined) prevMass = massNow;
    }

    if (modelKind !== "orbit" && modelKind !== "quadcopter" && apogeeM > 0 && apogeeT > 0 && apogeeT < vm.simTime - dt * 2) {
      events.push({ kind: "APOGEE", label: "Apogee", t: apogeeT, posX: apogeeX, posY: apogeeM, detail: `${apogeeM.toFixed(0)} m` });
    }
    events.sort((a, b) => a.t - b.t);

    const energyDriftPct =
      initialEnergy !== undefined && finalEnergy !== undefined && Math.abs(initialEnergy) > 1e-6
        ? ((finalEnergy - initialEnergy) / Math.abs(initialEnergy)) * 100
        : undefined;

    const elapsedMs = Math.max(0.001, performance.now() - start);
    const sha = vm.stateSha256Hex();
    const lines = [
      `engine:   AeroTick Deterministic VM (${mode}${opts.jit ? "; native Cranelift JIT requires local Rust toolchain" : ""})`,
      `model:    ${integratorLabel}`,
      `ticks:    ${vm.tick}`,
      `entities: ${entities}`,
      `sim_t:    ${vm.simTime.toFixed(6)} s`,
      `elapsed:  ${elapsedMs.toFixed(3)} ms`,
      `sha256:   ${sha}`,
    ];
    const pos = vm.readEntity0Vec3("pos");
    if (pos) lines.push(`pos[0]:   (${pos[0].toFixed(3)}, ${pos[1].toFixed(3)}, ${pos[2].toFixed(3)}) m`);
    const vel = vm.readEntity0Vec3("vel");
    if (vel) lines.push(`vel[0]:   (${vel[0].toFixed(3)}, ${vel[1].toFixed(3)}, ${vel[2].toFixed(3)}) m/s`);
    const q = vm.readEntity0Quat("quat");
    if (q) {
      lines.push(`quat[0]:  (${q[0].toFixed(6)}, ${q[1].toFixed(6)}, ${q[2].toFixed(6)}, ${q[3].toFixed(6)})`);
      lines.push(`q_drift:  ${maxQuatDrift.toExponential(3)} (max |‖q‖ - 1|)`);
    }
    if (modelKind === "orbit" && apogeeM > -Infinity && minAlt < Infinity) {
      lines.push(`apoapsis: ${(apogeeM / 1000).toFixed(2)} km | periapsis: ${(minAlt / 1000).toFixed(2)} km`);
    }
    if (mecoT !== undefined) lines.push(`MECO:     t = ${mecoT.toFixed(2)} s (mass reached ${dryMassVal} kg dry)`);
    if (energyDriftPct !== undefined && modelKind === "orbit") {
      lines.push(`ΔE/E0:    ${energyDriftPct >= 0 ? "+" : ""}${energyDriftPct.toFixed(4)}% (specific orbital energy)`);
    }
    const alt = vm.readEntity0Scalar("altitude");
    if (alt !== undefined && !pos) lines.push(`alt[0]:   ${alt.toFixed(6)} m`);
    const vz = vm.readEntity0Scalar("vz");
    if (vz !== undefined && !vel) lines.push(`vz[0]:    ${vz.toFixed(6)} m/s`);

    return {
      success: true,
      output: lines.join("\n") + "\n",
      durationMs: Math.round(elapsedMs),
      telemetry: {
        ticks: vm.tick,
        entities,
        dt,
        mode,
        sha256: sha,
        elapsedMs,
        modelKind,
        integratorLabel,
        earthRadius: isOrbital ? earthRadius : undefined,
        mu: muVal,
        targetAlt,
        dryMass: dryMassVal,
        maxQuatDrift: hasQuat ? maxQuatDrift : undefined,
        maxDynamicPressurePa: hasPos ? maxDynamicPressurePa : undefined,
        apogeeM: apogeeM > -Infinity ? apogeeM : undefined,
        apogeeT: apogeeM > -Infinity ? apogeeT : undefined,
        mecoT,
        energyDriftPct,
        events,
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

  const t0 = performance.now();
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
    const durationMs = Math.max(1, Math.round(performance.now() - t0));

    const lines = [
      `Captured ${checkpoints.length} checkpoints over ${ticks} ticks (${entities} entities)`,
      `  final SHA-256:    ${finalCp.sha256Hex}`,
      `  checkpoint size:  ${finalBlob.length} bytes (.aeroreplay binary format)`,
      `  rollback tick ${decoded.tick} -> ${ticks} SHA-256: ${rollbackHash} (match=${match})`,
    ];
    return {
      success: match,
      output: lines.join("\n") + "\n",
      durationMs,
      replaySummary: {
        ticks,
        entities,
        checkpoints: checkpoints.length,
        rollbackTick: decoded.tick,
        sizeBytes: finalBlob.length,
        finalHash: finalCp.sha256Hex,
        rollbackHash,
        match,
        durationMs,
      },
    };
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
