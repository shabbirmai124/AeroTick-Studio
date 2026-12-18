# AeroTick Ultra

**A deterministic, unit-aware 6-DoF physics DSL and compiler written in Rust.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/shabbirmai124/AeroTick-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/shabbirmai124/AeroTick-Studio/actions/workflows/ci.yml)

AeroTick Ultra v2.0 is a Rust workspace for describing aerospace, robotics, and rigid-body physics systems. It combines physical-dimension checking, 6-DoF data types, deterministic execution, Structure-of-Arrays (SoA) lowering, native JIT or VM execution, replay checkpoints, C ABI generation, and a language server.

The project is implemented entirely with Rust compiler and runtime infrastructure in the repository. `.aero` source files are first-class input files, while the C and Godot directories are interoperability examples.

<p align="center">
  <img src="public/assets/aistudio/aerotick-cli-preview.png" alt="AeroTick Ultra CLI preview" width="900">
</p>

## What Is Implemented

The repository contains a complete end-to-end project scaffold and compiler pipeline:

- **Source frontend** — zero-copy Logos lexer, Chumsky parser, source spans, diagnostics, AST, and an ariadne renderer.
- **Semantic analysis** — SI dimensional analysis, angular units, tensor and 6-DoF type checks, state safety rules, and compile-time allocation/recursion/loop constraints.
- **Intermediate representation** — unit-erased MIR with bounded-loop support, 32-byte-aligned SoA layout information, optimization passes, and cache-line statistics.
- **Backends** — LLVM IR emission and an optional LLVM/native-object backend, plus a Cranelift JIT backend and a Rayon-based Swarm VM.
- **Execution modes** — `f64` and fixed-point `Q32.32` numeric modes, multi-threaded entity execution, benchmarks, inline tests, replay capture, and SHA-256 rollback verification.
- **Integration** — generated C11/C++ headers, a C host example, a Godot GDExtension integration guide, and a JSON-RPC language server over stdio.
- **Examples** — rigid-body integration, a 6-DoF rocket, quadcopter PID control, and an invalid-physics diagnostic showcase.
- **Project quality** — workspace formatting, Clippy enforcement, unit/property/compile-fail tests, cross-platform GitHub Actions, and detailed in-code documentation.

### Physical Safety

AeroTick catches common simulation defects before execution:

1. Unit mismatches and incompatible quantities.
2. Invalid `sqrt` or `cbrt` dimensions.
3. Writes or reads to the wrong state buffer inside `step`.
4. Uninitialized `next` fields and unwritten state fields.
5. Heap allocation, recursion, and unbounded loops in deterministic kernels.
6. Structural mismatches between scalars, vectors, quaternions, matrices, and booleans.

Units are erased after semantic checking, so the runtime does not carry unit metadata.

## Quick Start

### Prerequisites

- Rust stable
- Cargo
- Git

Optional:

- LLVM 18, 19, or 20 for native object emission
- A C11 compiler for the C host example

### Build and Test

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

### Check and Test `.aero` Programs

```bash
cargo run -p aeroc -- check examples/reference_body.aero
cargo run -p aeroc -- check examples/rocket_6dof.aero
cargo run -p aeroc -- check examples/quadcopter_pid.aero
cargo run -p aeroc -- test examples/rocket_6dof.aero
cargo run -p aeroc -- test examples/quadcopter_pid.aero
```

The `test` command executes built-in test blocks and reports pass/fail output.

### Emit MIR and Integration Files

```bash
cargo run -p aeroc -- emit-ir --opt --stats examples/rocket_6dof.aero
cargo run -p aeroc -- emit-ir --llvm examples/reference_body.aero
cargo run -p aeroc -- emit-header examples/reference_body.aero -o aerotick.h
```

Generated headers include SoA layouts and compile-time C layout assertions.

### Run the VM or JIT

```bash
cargo run --release -p aeroc -- run examples/reference_body.aero --ticks 1000 --entities 100
cargo run --release -p aeroc -- run examples/rocket_6dof.aero --jit --ticks 1000 --entities 100
cargo run --release -p aeroc -- run examples/reference_body.aero --mode fixed64 --ticks 1000 --threads 4
```

`jit` uses the Cranelift backend; the default Swarm execution path uses the Rayon VM.

### Benchmark and Replay

```bash
cargo run --release -p aeroc -- bench examples/reference_body.aero --entities 1000 --ticks 1000 --jit --threads 4
cargo run --release -p aeroc -- replay examples/reference_body.aero --ticks 10000 --checkpoint-every 1000 --verify-rollback
```

Replay files use canonical little-endian data and SHA-256 verification to support deterministic checkpoint rollback.

### Format and the Language Server

```bash
cargo run -p aeroc -- fmt --check examples/rocket_6dof.aero
cargo run -p aerotick-lsp
```

The language server communicates through JSON-RPC over stdio. It provides diagnostics, hover information, and document symbols to compatible editors.

## CLI Commands

| Command | Purpose |
|---|---|
| `check <file>` | Parse and semantically validate an AeroTick source file |
| `test <file>` | Execute built-in physics test blocks |
| `emit-ir <file>` | Print MIR or LLVM IR, with optional optimization statistics |
| `emit-header <file>` | Generate a C11/C++ ABI header |
| `run <file>` | Execute a compiled kernel through the VM or JIT |
| `bench <file>` | Measure throughput across entities and ticks |
| `replay <file>` | Create and verify deterministic replay checkpoints |
| `fmt <file>` | Check or format AeroTick source |

Run `cargo run -p aeroc -- --help` for the current top-level options and `cargo run -p aeroc -- <command> --help` for command-specific flags.

## Language Overview

### Units and Constants

```aero
unit Thrust = N;
unit Inertia = kg*m^2;

const G0: m/s^2 = 1.0 g0;
const DRY_MASS: kg = 420.0 kg;
```

Supported dimensions include mass, length, time, current, temperature, amount, luminous intensity, and radians. Aerospace aliases include `km`, `cm`, `mm`, `ft`, `in`, `deg`, `rpm`, `kn`, `kN`, `bar`, `atm`, and `g0`.

### 6-DoF Types

- `Vec3<U>` — three-component vector with SIMD padding.
- `Quat` — unit quaternion used for rotation.
- `Mat3<U>` — 3 x 3 tensor/matrix type used for inertia and transformations.
- `Scalar<U>` — dimensioned scalar value.

Available quaternion, vector, and matrix operations include dot/cross/norm, normalization, quaternion conjugation/normalization/integration, quaternion rotation, and matrix inversion, transpose, construction, and diagonal construction.

### Pure Functions and Deterministic Kernels

```aero
fn aerodynamic_drag(vel: Vec3<m/s>, drag_k: kg/m) -> Vec3<N> {
    let speed: m/s = norm(vel);
    return -drag_k * (vel * speed);
}

state Body {
    pos: Vec3<m>;
    vel: Vec3<m/s>;
}

system Integrate(dt: s) {
    step(prev: Body) -> next: Body {
        next.vel = prev.vel;
        next.pos = prev.pos + prev.vel * dt;
    }
}
```

`step(prev) -> next` uses immutable previous state and a write-before-read next buffer. Pure functions must be side-effect-free and non-recursive. Deterministic kernels reject heap allocation, recursion, and unbounded loops.

### Inline Tests

```aero
test "quaternion_rotation_is_preserved" {
    let q: Quat = Quat(1.0, 0.0, 0.0, 0.0);
    let rotated: Vec3<m> = quat_rotate(q, Vec3(1.0 m, 2.0 m, 3.0 m));
    assert_approx(rotated.x, 1.0 m, 1e-9 m);
}
```

## Compiler Architecture

```text
.aero source
    |
    v
Lexer -> Parser -> Semantic Analysis -> MIR Lowering -> Optimization
                                                       |
                        +------------------------------+----------------+
                        |                              |                |
                        v                              v                v
                 Cranelift JIT                    LLVM IR         Rayon VM
                        |                              |                |
                 Native machine code              IR/.o output   SoA execution
                                                        |
                                                        v
                                              C/C++ ABI header
```

The frontend and runtime crates are separated into small Cargo packages so each stage can be tested independently and reused by the CLI or language server.

## Diagnostic Reference

| Code | Meaning |
|---|---|
| `E0101` | Invalid lexical token |
| `E0102` | Syntax or parser error |
| `E0201` | Unknown unit, symbol, function, or state field |
| `E0202` | Incompatible physical dimensions |
| `E0203` | Structural type mismatch |
| `E0210` | Invalid dimension for `sqrt` or `cbrt` |
| `E0301` | Mutation of read-only `prev` state |
| `E0302` | Read of an uninitialized `next` field |
| `E0303` | Forbidden allocation inside a deterministic kernel |
| `E0304` | Recursive pure function |
| `E0305` | Unbounded loop |
| `W0301` | State field not assigned in `step` |

## Repository Structure

```text
AeroTick-Studio/
├── crates/
│   ├── aeroc/                    # aeroc command-line compiler
│   ├── aerotick-abi/             # C11/C++ header generation
│   ├── aerotick-ast/             # Abstract syntax tree
│   ├── aerotick-codegen-cranelift/# Cranelift JIT backend
│   ├── aerotick-codegen-llvm/    # LLVM IR/native object backend
│   ├── aerotick-lexer/           # Logos tokenization
│   ├── aerotick-lsp/             # Stdio language server
│   ├── aerotick-mir/             # MIR and optimization passes
│   ├── aerotick-parser/          # Chumsky source parser
│   ├── aerotick-sema/            # Dimensions and state safety
│   ├── aerotick-span/            # Source locations and diagnostics
│   └── aerotick-vm/              # SoA VM, replay, fixed-point mode
├── bindings/
│   ├── c_example/                # C11 host example
│   └── godot_gdextension/        # Godot integration guide
├── docs/
│   └── terminal-preview.html     # CLI documentation preview
├── examples/
│   ├── reference_body.aero       # Basic rigid-body integration
│   ├── rocket_6dof.aero          # 6-DoF rocket example and tests
│   ├── quadcopter_pid.aero       # PID controller example
│   └── invalid_physics.aero      # Diagnostic showcase
├── public/assets/                # README and documentation media
├── Cargo.toml                    # 12-crate Cargo workspace
├── CHANGELOG.md                  # Release history
└── LICENSE                       # MIT license
```

## Native LLVM Backend

LLVM support is feature-gated. Enable the LLVM version matching the installed toolchain:

```bash
cargo run -p aeroc --features llvm18 -- emit-ir --llvm examples/reference_body.aero
cargo run -p aeroc --features llvm19 -- emit-ir --llvm examples/reference_body.aero
cargo run -p aeroc --features llvm20 -- emit-ir --llvm examples/reference_body.aero
```

Exact LLVM availability depends on the host system and the compiled inkwell feature configuration.

## CI

GitHub Actions runs on Linux, macOS, and Windows. The pipeline checks formatting, runs Clippy with warnings denied, executes the complete workspace tests, and smoke-tests core CLI workflows.

See [CHANGELOG.md](CHANGELOG.md) for the release history and implementation notes.

## Author

Created and maintained by [Md Shabbir Mia](mailto:shabbirmia520@gmail.com).

## License

AeroTick Ultra is licensed under the [MIT License](LICENSE).