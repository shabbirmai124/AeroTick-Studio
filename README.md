# AeroTick Studio v2.0

**A deterministic, unit-aware 6-DoF physics DSL, compiler, and interactive simulation IDE.**

[![License: MIT](https://img.shields.io/badge/License-MIT-879A39.svg)](LICENSE)
[![CI](https://github.com/shabbirmai124/AeroTick-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/shabbirmai124/AeroTick-Studio/actions/workflows/ci.yml)
[![Rust](https://img.shields.io/badge/Rust-Edition%202024-2D6E6A.svg)](Cargo.toml)
[![Web IDE](https://img.shields.io/badge/Web%20IDE-Float64%20%26%20Q32.32%20Fixed64-3AA99F.svg)](public/index.html)

AeroTick Studio v2.0 combines a strongly typed, SI-dimension-checked physics programming language (`.aero`), an optimizing Structure-of-Arrays (SoA) compiler, deterministic execution in both `Float64` and `Q32.32 Fixed64`, SHA-256 rollback replay, multi-target code generation (`#![no_std]` Rust, C11 ABI, MIR, and LLVM IR), and a sleek warm-ink browser IDE with live animated flight and attitude viewports.

<p align="center">
  <img src="public/assets/readme/01-studio-workbench.svg" alt="AeroTick Studio v2.0 Warm-Ink IDE Workbench showing rocket_6dof.aero syntax highlighting, SI dimensional checking, and columnar SoA layout savings" width="100%">
</p>

---

## Table of Contents

1. [Visual Feature Tour (10 Illustrated Views)](#visual-feature-tour)
2. [What AeroTick Studio Is](#what-aerotick-studio-is)
3. [Key Engineering Upgrades in v2.0](#key-engineering-upgrades-in-v20)
4. [Quick Start (Web Studio & Pure-Rust Workspace)](#quick-start)
5. [Dual-Runtime Architecture](#dual-runtime-architecture)
6. [Simulation Models & Live Telemetry](#simulation-models--live-telemetry)
7. [Compile-Time Safety & Diagnostic Reference](#compile-time-safety--diagnostic-reference)
8. [Columnar SoA Memory Layout Optimization](#columnar-soa-memory-layout-optimization)
9. [Multi-Target Code Generation](#multi-target-code-generation)
10. [Benchmarks & Throughput](#benchmarks--throughput)
11. [Language Overview (`.aero` DSL)](#language-overview)
12. [CLI Command Reference](#cli-command-reference)
13. [Repository Structure](#repository-structure)
14. [Author & License](#author--license)

---

## Visual Feature Tour

Every figure below is generated directly from live AeroTick Studio compiler output, exact `.aero` source code, and verified telemetry frames — matching the warm-ink Flexoki aerospace palette used in the web IDE (`#100F0D` canvas, `#171614` editor, `#12110F` output panel, `#2D6E6A` petrol teal, `#DAB03A` warm brass, `#9CAF6E` olive-khaki, `#DA702C` amber, `#D14D41` terracotta).

### 1. Warm-Ink Aerospace Workbench (`rocket_6dof.aero`)

The primary workspace brings together the Explorer sidebar (`Examples`, `Simulation` arithmetic & tick controls, `Outputs & Tools`), a single-pass syntax-highlighted `.aero` editor with active-line gutter tracking and thin dark scrollbars, and a structured Inspector pane for unit checks, test reports, replay verification, and generated targets.

- Canonical SI unit ordering (`kg*m^2`) during semantic reporting.
- Sequence-guarded, abortable async file switching (`AbortController`) so stale compiler output can never overwrite a newly selected model.
- Live elapsed timing (`Passed · 2 ms`) displayed cleanly in the status bar after each action.

<p align="center">
  <img src="public/assets/readme/01-studio-workbench.svg" alt="AeroTick Studio Workbench" width="100%">
</p>

---

### 2. Live 6-DoF Rocket Ascent Viewport (`rocket_6dof.aero`)

Running `rocket_6dof.aero` opens an animated DPR-scaled canvas flight viewport driven by the real 6-DoF state stream (`pos`, `vel`, `quat`, `mass`):

- Curved petrol-teal trajectory ribbon with dashed future flight path arc and ground downrange markers.
- Rocket silhouette rotated directly by the live quaternion pitch angle (`pitchRad`, reaching **28.6°** at `t = 10.0 s`) with flickering exhaust plume while `mass > DRY_MASS`.
- Rotating circular **Attitude Pitch Dial** (`PITCH`) with warm-brass aircraft reticle in the upper right.
- Corner telemetry HUD (`ALT`, `VEL`, `PITCH`, `MASS`), playback scrubber (`Play / Pause / Replay`, `Reset`, `0.5× / 1× / 2×`), and synced dual-axis position/velocity chart.

<p align="center">
  <img src="public/assets/readme/02-rocket-6dof-viewport.svg" alt="6-DoF Rocket Ascent Viewport and Quaternion Attitude Pitch Dial" width="100%">
</p>

---

### 3. Quadcopter PID Hover Controller Viewport (`quadcopter_pid.aero`)

The quadcopter viewport visualizes closed-loop vertical altitude control against the `TARGET 10.0 m` setpoint:

- Minimalist level quadcopter frame with micro-stabilization shimmer, spinning rotor blur discs, and downwash cones scaled by real `rotorSpeed` (`122.8 rad/s` on takeoff → `80.5 rad/s` hovering).
- Dashed warm-brass `TARGET 10.0 m` setpoint line with live vertical error bracket (`Δerr`) and numeric readout.
- Vertical velocity vector arrow showing climb/descent damping as altitude rises from `1.00 m`, slightly overshoots to `10.74 m`, and settles at **10.16 m**.

<p align="center">
  <img src="public/assets/readme/03-quadcopter-pid-viewport.svg" alt="Quadcopter PID Hover Controller Viewport" width="100%">
</p>

---

### 4. Reference Body 2D Kinematic Viewport (`reference_body.aero`)

The baseline rigid-body kinematics example plots exact 2D `(X, Y)` motion from `(0.0, 120.4 m)` to **`(280.0, 639.6 m)`**:

- Glowing olive-sage trajectory curve with dashed future arc and grid coordinates.
- Dashed axis crosshair projections linking the body back to ground and altitude axes.
- Velocity vector arrow scaled to speed (**68.0 m/s** final) and synced dual-axis time-series chart underneath.

<p align="center">
  <img src="public/assets/readme/04-reference-body-viewport.svg" alt="Reference Body 2D Kinematic Viewport" width="100%">
</p>

---

### 5. Ariadne-Style Compile-Fail Diagnostics (`invalid_physics.aero`)

The `invalid_physics.aero` fixture deliberately exercises all five core physical and determinism diagnostics (`E0202`, `E0210`, `E0301`, `E0303`, `E0305`):

- **Clickable `file:line:col` headers** jump the editor straight to the offending token.
- **Dedented code frames** keep caret underlines pixel-aligned inside narrow split panes with zero horizontal clipping.
- **Wrapped annotation notes** display primary errors in terracotta (`#E48C84`) and secondary type spans in muted teal (`#8ABEB7`).
- **One-click `Fix All 5 Errors` button** replaces the editor buffer with a valid, deterministic version (`0 errors, 0 warning(s)`) while keeping the original `examples/invalid_physics.aero` test fixture untouched when reloaded.

<p align="center">
  <img src="public/assets/readme/05-diagnostics-showcase.svg" alt="Ariadne-style Compile-Fail Diagnostics Panel" width="100%">
</p>

---

### 6. Structured Test Suite Verification Panel

Clicking **Test Suite** executes inline `test` blocks inside the deterministic VM and renders a dense engineering report rather than a sparse log line:

- Displays passed/failed counts, real execution duration (`7 ms`), unit aliases verified, states checked, and systems validated.
- Lists each inline test case (`[PASS] rocket_6dof_units_and_tensors`) alongside 64-byte aligned SoA layout summaries.

<p align="center">
  <img src="public/assets/readme/06-test-suite-panel.svg" alt="Structured Test Suite Panel" width="100%">
</p>

---

### 7. Deterministic Replay & SHA-256 Rollback Verification

Clicking **Replay** captures periodic binary `.aeroreplay` snapshots across the full simulation run, restores the midpoint checkpoint (`tick 500`), re-simulates forward to `tick 1000`, and verifies exact SHA-256 parity:

- Canonical little-endian state encoding (`18,038 B` snapshot for `64` entities of `Rocket6DoF`).
- Displays full 64-hex-character final and rolled-back hashes side by side confirming exact binary equality (`ac1d7d6845253f7ab5afb04f5607458a7c842f75ad4d46f4fc1f2786951c12cb`).

<p align="center">
  <img src="public/assets/readme/07-replay-determinism.svg" alt="Deterministic Replay and SHA-256 Rollback Verification" width="100%">
</p>

---

### 8. True Columnar SoA Memory Layout Optimization

The compiler analyzes alignment padding and trailing 64-byte cache-line slack automatically:

- **`Rocket6DoF` (9 fields, 64 entities):** switches from a padded `280 B/entity` SIMD4 slot (`56 B` internal pad + `40 B` trailing slack = `70.0%` util, `20,480 B` total) to **28 contiguous scalar columns (`224 B/entity`, `0 B` internal pad, `100.0%` cache-line util, `14,336 B` total)** — saving **`3,584 B` of padding** and **`6,144 B` overall (`-30.0%`)**.
- **`Body` (`reference_body.aero`, 64 entities):** saves `24 B` pad + `24 B` slack per entity (**`-3,072 B` total**, `100.0%` util).
- **`Quadcopter` (`quadcopter_pid.aero`):** already packed scalar fields with **`0 B` internal padding** (`56 B/entity`).

<p align="center">
  <img src="public/assets/readme/08-soa-memory-layout.svg" alt="Padded AoS vs True Columnar SoA Memory Layout Diagram" width="100%">
</p>

---

### 9. Multi-Target Code Generation (`#![no_std]` Rust, C11, MIR & LLVM IR)

Once physical dimensions pass semantic analysis, AeroTick erases all unit metadata and emits zero-overhead target artifacts:

- **Pure-Rust `#![no_std]` Module (`emit-rust`):** generates `<State>Columns<'a, T>` / `<State>ColumnsMut<'a, T>` columnar SoA slices with `FixedQ32` / `SimF64` wrappers and idiomatic snake_case kernel signatures (`pub fn step_rocket_6dof_step`).
- **C11 / C++ ABI Header (`emit-header`):** emits cross-language SoA interface declarations compatible with C hosts and Godot GDExtension.
- **Optimized MIR & LLVM IR (`emit-ir`):** outputs unit-erased intermediate representations with layout and cache-line statistics.

<p align="center">
  <img src="public/assets/readme/09-codegen-targets.svg" alt="Multi-Target Code Generation: Rust no_std Module, C11 Header, and MIR" width="100%">
</p>

---

### 10. Compiler Architecture & Live Benchmark Throughput

AeroTick follows a strict multi-stage pipeline with zero runtime dimensional overhead, implemented across both the 13-crate native Rust workspace (Cranelift JIT, Rayon multi-threaded VM, optional LLVM 18/19/20, pure-Rust Axum/Maud web server) and the browser-ready TypeScript/Express Studio engine.

<p align="center">
  <img src="public/assets/readme/10-compiler-architecture.svg" alt="Compiler Architecture Pipeline and Live Float64 vs Q32.32 Benchmark Throughput" width="100%">
</p>

---

## What AeroTick Studio Is

AeroTick is a domain-specific programming language, compiler, deterministic simulation runtime, and interactive IDE for aerospace, robotics, and rigid-body physics systems. A `.aero` program declares:

- Named SI unit aliases (`unit Thrust = N;`, `unit Inertia = kg*m^2;`)
- Typed physical constants (`const G0: m/s^2 = 1.0 g0;`)
- Persistent simulation states (`state Rocket6DoF { ... }`)
- Pure, side-effect-free helper functions (`fn aerodynamic_drag(...)`)
- Deterministic update kernels (`system Rocket6DoFStep(dt: s) { step(prev) -> next { ... } }`)
- Inline unit and tensor verification tests (`test "rocket_6dof_units_and_tensors" { ... }`)

The compiler guarantees that incompatible dimensions cannot be combined, `prev` state cannot be mutated, `next` fields are explicitly initialized, heap allocation is forbidden inside hot kernels, and loops are statically bounded.

> **Engineering Note:** Compile-time validation verifies dimensional consistency, structural typing, and determinism rules — it does not certify flight safety or real-world physical fidelity of user-supplied vehicle parameters.

---

## Key Engineering Upgrades in v2.0

- **Warm-Ink Flexoki Aerospace IDE:** replaced generic dark-blue/neon-cyan styling with warm carbon surfaces (`#100F0D` / `#171614` / `#12110F`), muted petrol teal (`#2D6E6A` / `#5FB3A8`), brass types (`#DAB03A`), olive-khaki units (`#9CAF6E`), terracotta errors (`#D14D41`), active-line gutter highlighting, and thin dark scrollbars.
- **Race-Free State Management:** added `AbortController` and monotonic sequence tokens (`loadSeq` / `execSeq`) to prevent stale responses or stuck `Running…` labels when switching files or spamming commands.
- **Live Animated Flight Viewports:** dedicated physics renderers for Rocket 6-DoF (with live quaternion pitch dial & exhaust plume), Quadcopter PID Hover (with setpoint line, rotor downwash & error bracket), and Reference Body 2D Kinematics (with axis projections & velocity vector).
- **Columnar SoA Reporting:** reports both internal padding and trailing cache-line slack, quantifying exact byte savings at 64 entities.
- **Pure-Rust `#![no_std]` Codegen:** emits zero-dependency Rust columnar slice interfaces (`Rocket6DoFColumns`, `step_rocket_6dof_step`) alongside C11 headers and MIR/LLVM IR.
- **Quaternion Drift Telemetry:** tracks maximum quaternion norm drift (`q_drift = 2.22e-16` on `rocket_6dof.aero`) across simulation ticks.
- **Deduplicated Ariadne Diagnostics:** clean, unclipped cards with clickable `file:line:col` navigation and one-click `Fix All 5 Errors` recovery for the showcase fixture.

---

## Quick Start

### Option A — Live Web Studio (Node.js / TypeScript)

Runs in any Node 22+ environment with zero Rust toolchain required:

```bash
npm install
npm run build
npm start
# Open http://localhost:3000
```

### Option B — Pure-Rust Native Workspace (`aeroc` CLI & `aerotick-web`)

Requires Rust stable (Edition 2024) and Cargo:

```bash
git clone https://github.com/shabbirmai124/AeroTick-Studio.git
cd AeroTick-Studio

# Format, lint, and test all crates
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Run the pure-Rust Axum + Maud Web UI (http://localhost:8080)
cargo run -p aerotick-web

# Check, test, and run via native CLI
cargo run -p aeroc -- check examples/rocket_6dof.aero
cargo run -p aeroc -- test examples/rocket_6dof.aero
cargo run --release -p aeroc -- run examples/rocket_6dof.aero --jit --ticks 1000 --entities 64
cargo run --release -p aeroc -- run examples/reference_body.aero --mode fixed64 --ticks 1000 --threads 4
```

---

## Dual-Runtime Architecture

| Capability | Web Studio (`server.ts` + `src/aerotick/*`) | Native Rust (`crates/*`) |
|---|---|---|
| Frontend IDE | Warm-ink HTML5 + Canvas + ES2022 (`public/index.html`) | Pure-Rust SSR via Axum 0.8 + Maud 0.27 (`crates/aerotick-web`) |
| Lexer, Parser & SI Sema | Full TypeScript port (`lexer.ts`, `parser.ts`, `sema.ts`) | Logos + Chumsky + Ariadne (`aerotick-lexer`, `parser`, `sema`) |
| Execution Engines | Deterministic VM (`Float64` & `Q32.32 Fixed64`) | Cranelift JIT (`Float64`) + Rayon multi-threaded VM (`f64` / `Q32.32`) |
| Code Generation | MIR, LLVM IR text, C11 Header, `#![no_std]` Rust Module | MIR, LLVM IR (optional native `.o` via LLVM 18–20), C11 Header |
| Replay & Hashing | Binary `.aeroreplay` snapshots + SHA-256 rollback parity | Binary `.aeroreplay` snapshots + SHA-256 rollback parity |
| Language Server | Built-in syntax highlighting & clickable diagnostics | JSON-RPC LSP over stdio (`aerotick-lsp`) |

> **Honesty Note:** Inside hosted browser containers without `cargo`/`rustc`, the live preview runs the full TypeScript/Express port on port 3000. Native Cranelift JIT compilation and Rayon multi-threaded swarm benchmarks execute locally via the Rust workspace (`crates/aeroc` and `crates/aerotick-web`).

---

## Simulation Models & Live Telemetry

All values below are measured directly from the deterministic VM at `1000 ticks`, `dt = 0.01 s` (`10.00 s` simulated):

| Example File | System | Final Position (`Float64`) | Final Velocity / Speed | Key Metric | SHA-256 Prefix (`entities=1`) |
|---|---|---|---|---|---|
| `examples/rocket_6dof.aero` | `Rocket6DoFStep` | `(104.15, 476.78) m` | `(-22.78, 88.66) m/s` (`91.54 m/s`) | `pitch = 28.6°`, `mass = 1158.0 kg`, `q_drift = 2.22e-16` | `c2fab52a8706` |
| `examples/quadcopter_pid.aero` | `QuadcopterHover` | `alt = 10.16 m` (target `10.0 m`) | `vz = -0.05 m/s` | `rotor = 80.51 rad/s`, peak `10.74 m` | `2b7b24d29f45` |
| `examples/reference_body.aero` | `Integrate` | `(280.00, 639.57) m` | `(28.00, 61.93) m/s` (`67.97 m/s`) | `mass = 100.0 kg`, `0` drift | `64f328cbdf6b` |
| `examples/invalid_physics.aero` | `FaultyKernel` | *Compile-fail fixture* | — | Reports `E0202`, `E0210`, `E0301`, `E0303`, `E0305` | — |

Both `Float64` and `Q32.32 Fixed64` modes produce closely matching trajectories (agreeing to `~1e-6` or tighter across all three runnable models), with `bit_exact_f64` verified across sequential replay rollbacks.

---

## Compile-Time Safety & Diagnostic Reference

| Code | Severity | Meaning | Example Trigger |
|---|---|---|---|
| `E0101` | Error | Invalid lexical token | Unrecognized character or malformed literal |
| `E0102` | Error | Syntax or parser error | Missing delimiter or invalid declaration |
| `E0201` | Error | Unknown unit, symbol, function, or field | Undeclared identifier or unknown SI alias |
| `E0202` | Error | Incompatible physical dimensions | `10.0 m + 5.0 kg` (`Scalar<m>` vs `Scalar<kg>`) |
| `E0203` | Error | Structural type mismatch | Adding `Vec3` to `Scalar` or passing `Mat3` as `Quat` |
| `E0210` | Error | Invalid dimension for `sqrt` or `cbrt` | `sqrt(10.0 m)` (odd exponent cannot yield integer dim) |
| `E0301` | Error | Mutation of immutable `prev` state | `prev.pos = ...` inside `step` (write `next.pos`) |
| `E0302` | Error | Read of uninitialized `next` field | Reading `next.vel` before assignment |
| `E0303` | Error | Forbidden heap allocation in kernel | `let scratch = alloc(128);` inside `step` |
| `E0304` | Error | Recursive pure function | Self-calling helper function |
| `E0305` | Error | Unbounded loop in deterministic kernel | `while dt > 0.0 s { ... }` inside `step` |
| `W0301` | Warning | State field not assigned in `step` | Missing assignment to a declared field of `next` |

---

## Columnar SoA Memory Layout Optimization

| State | Fields | Padded SIMD4 Layout (64 ent) | True Columnar SoA (64 ent) | Padding Saved | Total Saved | Final Line Util |
|---|---:|---:|---:|---:|---:|---:|
| `Rocket6DoF` | 9 | `20,480 B` (`280 B/ent`, `70.0%`) | `14,336 B` (`224 B/ent`) | `-3,584 B` | **`-6,144 B` (-30.0%)** | **`100.0%`** |
| `Body` | 4 | `8,192 B` (`104 B/ent`, `62.5%`) | `5,120 B` (`80 B/ent`) | `-1,536 B` | **`-3,072 B` (-37.5%)** | **`100.0%`** |
| `Quadcopter` | 7 | `4,096 B` (`56 B/ent`, `87.5%`) | `3,584 B` (`56 B/ent`) | `0 B` | `-512 B` slack | **`100.0%`** |

---

## Multi-Target Code Generation

From the Studio sidebar or REST API (`POST /api/execute`):

- `command: "emit-rust"` — `#![no_std]` Rust columnar SoA slices (`Rocket6DoFColumns<'a, T>`, `Rocket6DoFColumnsMut<'a, T>`, `FixedQ32`, `SimF64`, `pub fn step_rocket_6dof_step(...)`).
- `command: "emit-header"` — C11/C++ compatible ABI header (`aerotick.h`) for native host applications (`bindings/c_example/`) and Godot GDExtension (`bindings/godot_gdextension/`).
- `command: "emit-ir"` — unit-erased optimized MIR (`llvm: false`) or textual LLVM IR (`llvm: true`).

---

## Benchmarks & Throughput

Measured live on the deterministic TypeScript VM (`64 entities × 1,000 ticks`, `dt = 0.01 s`, single-threaded Node.js 22):

| Example | Float64 VM | `ns/ent-tick` | `Q32.32 Fixed64` VM | `ns/ent-tick` | Replay Checkpoints | Rollback SHA-256 |
|---|---:|---:|---:|---:|---:|---|
| `reference_body.aero` | **428,951 ent-ticks/s** (`149.2 ms`) | `2,331.3` | **123,603 ent-ticks/s** (`517.8 ms`) | `8,090.4` | `10` (`6,768 B`) | Exact match (`ccdc7c1ce88a`) |
| `quadcopter_pid.aero` | **112,752 ent-ticks/s** (`567.6 ms`) | `8,869.0` | **64,677 ent-ticks/s** (`989.5 ms`) | `15,461.5` | `10` (`3,702 B`) | Exact match (`a70c2dedcca0`) |
| `rocket_6dof.aero` | **111,701 ent-ticks/s** (`573.0 ms`) | `8,952.4` | **43,083 ent-ticks/s** (`1,485.5 ms`) | `23,210.9` | `10` (`18,038 B`) | Exact match (`ac1d7d684525`) |

> For maximum native throughput, execute via `cargo run --release -p aeroc -- bench examples/rocket_6dof.aero --entities 1000 --ticks 1000 --jit --threads 4` using the Cranelift JIT and Rayon multi-threaded swarm.

---

## Language Overview

```aero
unit Thrust = N;
unit Inertia = kg*m^2;

const G0: m/s^2 = 1.0 g0;
const DRY_MASS: kg = 420.0 kg;

fn aerodynamic_drag(vel: Vec3<m/s>, drag_k: kg/m) -> Vec3<N> {
    let speed: m/s = norm(vel);
    return -drag_k * (vel * speed);
}

state Rocket6DoF {
    pos: Vec3<m>;
    vel: Vec3<m/s>;
    thrust: Vec3<Thrust>;
    omega: Vec3<rad/s>;
    quat: Quat;
    inertia: Mat3<Inertia>;
    mass: kg;
    fuel_rate: kg/s;
    drag_k: kg/m;
}

system Rocket6DoFStep(dt: s) {
    step(prev: Rocket6DoF) -> next: Rocket6DoF {
        let active_thrust: Vec3<N> = if prev.mass > DRY_MASS { prev.thrust } else { Vec3(0.0 N, 0.0 N, 0.0 N) };
        let thrust_world: Vec3<N> = quat_rotate(prev.quat, active_thrust);
        let drag: Vec3<N> = aerodynamic_drag(prev.vel, prev.drag_k);
        let gravity: Vec3<N> = Vec3(0.0 N, -prev.mass * G0, 0.0 N);
        let net_force: Vec3<N> = thrust_world + drag + gravity;
        let accel: Vec3<m/s^2> = net_force / prev.mass;

        let lever: Vec3<m> = Vec3(0.0 m, -1.5 m, 0.0 m);
        let torque: Vec3<N*m> = cross(lever, active_thrust) * 0.01;
        let inv_inertia: Mat3<1/(kg*m^2)> = mat3_inv(prev.inertia);
        let torque_rad: Vec3<N*m*rad> = torque * 1.0 rad;
        let alpha: Vec3<rad/s^2> = inv_inertia * torque_rad;
        let next_omega: Vec3<rad/s> = prev.omega + alpha * dt;

        next.omega = next_omega;
        next.quat = quat_integrate(prev.quat, next_omega, dt);
        next.vel = prev.vel + accel * dt;
        next.pos = prev.pos + prev.vel * dt;
        next.mass = if prev.mass > DRY_MASS { prev.mass - prev.fuel_rate * dt } else { DRY_MASS };
        next.thrust = prev.thrust;
        next.inertia = prev.inertia;
        next.fuel_rate = prev.fuel_rate;
        next.drag_k = prev.drag_k;
    }
}
```

Supported SI base dimensions include `kg`, `m`, `s`, `A`, `K`, `mol`, `cd`, and `rad`, plus derived units (`N`, `kN`, `J`, `W`, `Pa`, `Hz`) and aerospace aliases (`km`, `cm`, `mm`, `ft`, `in`, `deg`, `rpm`, `kn`, `bar`, `atm`, `g0`). Supported tensor types are `Scalar<U>`, `Vec3<U>`, `Quat`, `Mat3<U>`, `Mat4`, and `Bool`.

---

## CLI Command Reference

| Command | Purpose |
|---|---|
| `aeroc check <file> [--json]` | Parse and validate SI dimensions, types, and kernel rules |
| `aeroc test <file>` | Run inline `test` assertion blocks |
| `aeroc emit-ir <file> [--llvm]` | Emit optimized unit-erased MIR or LLVM IR |
| `aeroc emit-header <file> [-o path]` | Generate C11/C++ ABI header (`aerotick.h`) |
| `aeroc run <file> [--jit] [--mode fixed64]` | Execute ticks via Cranelift JIT or Rayon VM |
| `aeroc bench <file> [--entities N] [--ticks T]` | Benchmark throughput, `ns/ent-tick`, and memory layout |
| `aeroc replay <file> [--verify-rollback]` | Capture `.aeroreplay` snapshots and verify SHA-256 parity |
| `aeroc fmt <file> [--check]` | Format `.aero` source canonically (4-space indentation) |
| `aerotick-lsp` | Run JSON-RPC Language Server over stdio |

---

## Advanced 2D Physics Showcase

Two new multi-minute physical models extend AeroTick Studio beyond short test arcs, with **live unclipped readout strips above the canvas** (zero HUD-over-axis overlap), real event diamond markers, toggleable velocity/acceleration vectors, and full transparency on integrator choice and atmospheric approximations.

### 11. Sounding Rocket Gravity Turn (`gravity_turn_ascent.aero` — 144 s Full Mission)

![AeroTick Studio Sounding Rocket Gravity Turn](public/assets/readme/11-gravity-turn-ascent.svg)

A complete burn → MECO → coast → apogee → descent sounding rocket flight integrated with **Symplectic Euler** (`3,600 ticks × 0.04 s = 144.0 s`):

| Metric | Verified Live Value |
|---|---|
| **MECO** (dry-mass cutoff at `420 kg`) | `t = 32.52 s` · `8,566 m` altitude · `2.46 km` downrange |
| **Apogee** | `t = 54.76 s` · **`11,946 m`** altitude · `4.77 km` downrange |
| **Touchdown** (ground clamp) | `t = 135.28 s` · **`6.81 km`** downrange |
| **Max q** (ISA exponential reference) | **`53.1 kPa`** |
| **Max quaternion drift (`|‖q‖ - 1|`)** | **`2.22e-16`** (IEEE-754 machine epsilon) |
| **Atmosphere assumption** | `rho(h) ≈ 1.225 / (1 + max(h, 0) / 8500 m)` (rational decay; no `exp` builtin in DSL) |

### 12. 2D Keplerian Elliptical Orbit (`satellite_orbit_2d.aero` — 7,200 s Full Orbit)

![AeroTick Studio 2D Keplerian Orbit](public/assets/readme/12-satellite-orbit-2d.svg)

A two-body planar Earth orbit driven by inverse-square gravity (`a = -μ/|r|³ · r`, `μ = 3.986004418e14 m³/s²`, `R⊕ = 6,371 km`) over `3,600 ticks × 2.0 s = 7,200 s` (2.0 hours):

| Metric | Verified Live Value |
|---|---|
| **Periapsis** | **`400.0 km`** (injection altitude) |
| **Apoapsis** | **`4,063.2 km`** at `t = 3,978 s` |
| **Peak orbital speed** | **`8.45 km/s`** |
| **Specific orbital energy drift (`ΔE/E0`)** | **`-0.0375%`** (bounded by Symplectic Euler) |
| **Honest limitation** | Point-mass Earth; omits J2 oblateness, atmospheric drag, and 3rd-body perturbations |

### Numerical Methods & Honesty Matrix

| Model | Default Span | Integrator | Key Physical Assumptions |
|---|---|---|---|
| `rocket_6dof.aero` | `30 s` (`3000 × 0.01 s`) | Explicit Euler | Flat Earth `g₀ = 9.80665 m/s²`, quadratic drag, quaternion torque coupling |
| `gravity_turn_ascent.aero` | `144 s` (`3600 × 0.04 s`) | Symplectic Euler | Flat Earth `g₀`, rational ISA density decay, dry-mass cutoff (`420 kg`), ground clamp |
| `satellite_orbit_2d.aero` | `7200 s` (`3600 × 2.0 s`) | Symplectic Euler | Point-mass Earth `μ = 3.986e14 m³/s²`, planar two-body orbit, no drag |
| `quadcopter_pid.aero` | `12 s` (`1200 × 0.01 s`) | Explicit Euler | Vertical 1-D PID loop tracking `10.0 m` setpoint with clamped rotor command |
| `reference_body.aero` | `20 s` (`2000 × 0.01 s`) | Explicit Euler | Flat Earth `g₀`, constant thrust, zero drag (SoA memory layout baseline) |

---

## Impact & Why AeroTick Matters

1. **Eliminates unit-conversion bugs at compile time:** Historical aerospace failures (such as the Mars Climate Orbiter mismatch) happen when incompatible physical units silently mix at runtime. AeroTick rejects `m + kg`, `sqrt(m)`, and mismatched torque/inertia tensors before a single simulation tick executes.
2. **Guarantees bit-exact reproducible debugging:** Every run outputs a canonical little-endian SHA-256 hash, and `Replay` captures `.aeroreplay` snapshots to roll back mid-flight and prove identical state reproduction down to the last bit.
3. **Bridges physics safety with low-level cache performance:** Comparing padded SIMD4 SoA layouts against `#![no_std]` pure-Rust columnar slices (`0 B` internal padding, `100.0%` cache-line utilization) lets engineers verify real memory savings alongside physical correctness.
4. **Pure-Rust parity with zero external runtime lock-in:** The entire compiler, VM, C11/`#![no_std]` Rust emitters, and Axum 0.8 web server (`crates/aerotick-web`) live in a self-contained Rust Edition 2024 workspace serving the exact same `public/index.html` UI. (In hosted browser sandboxes without `cargo`/`rustc`, the identical Node.js/TypeScript server powers the live preview.)

---

## Repository Structure

```text
AeroTick-Studio/
├── crates/
│   ├── aeroc/                      # Native CLI pipeline & commands
│   ├── aerotick-abi/               # C11 header & #![no_std] pure-Rust columnar emitter
│   ├── aerotick-ast/               # Abstract syntax tree definitions
│   ├── aerotick-codegen-cranelift/ # Cranelift native JIT backend
│   ├── aerotick-codegen-llvm/      # LLVM IR & feature-gated object emitter
│   ├── aerotick-lexer/             # Zero-copy Logos lexer
│   ├── aerotick-lsp/               # JSON-RPC language server over stdio
│   ├── aerotick-mir/               # Unit-erased MIR, SoA layouts & optimizer
│   ├── aerotick-parser/            # Chumsky parser & diagnostics
│   ├── aerotick-sema/              # SI dimensional algebra & step safety
│   ├── aerotick-span/              # Source spans & Ariadne rendering
│   ├── aerotick-vm/                # Rayon SoA VM, Q32.32 & replay checkpoints
│   └── aerotick-web/               # Pure-Rust Axum 0.8 Studio server (in-process crates)
├── src/aerotick/                   # TypeScript preview mirror (for Node-only sandboxes)
├── server.ts                       # Express 5 preview server (port 3000)
├── public/
│   ├── index.html                  # Warm-ink AeroTick Studio IDE & Canvas viewports
│   └── assets/readme/              # 12 verified vector SVG documentation figures
├── bindings/
│   ├── c_example/                  # C11 host integration example
│   └── godot_gdextension/          # Godot GDExtension integration guide
├── examples/
│   ├── rocket_6dof.aero            # 6-DoF rocket ascent & tensor tests
│   ├── gravity_turn_ascent.aero    # Full burn -> MECO -> apogee -> touchdown mission
│   ├── satellite_orbit_2d.aero     # 2D Keplerian elliptical LEO orbit
│   ├── quadcopter_pid.aero         # Quadcopter hover PID controller
│   ├── reference_body.aero         # 2D rigid-body kinematics & SoA baseline
│   └── invalid_physics.aero        # Intentional 5-error compile-fail fixture
├── Cargo.toml                      # Rust Edition 2024 workspace
├── package.json                    # Preview build & server scripts
└── LICENSE                         # MIT License (Md Shabbir Mia)
```

---

## Author & License

Created and maintained exclusively by **Md Shabbir Mia** ([shabbirmia520@gmail.com](mailto:shabbirmia520@gmail.com)).  
AeroTick Studio is released under the [MIT License](LICENSE).