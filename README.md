# AeroTick Ultra

**A deterministic, unit-aware 6-DoF physics DSL and compiler written in Rust.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/shabbirmai124/AeroTick-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/shabbirmai124/AeroTick-Studio/actions/workflows/ci.yml)

AeroTick Ultra v2.0 is a Rust workspace for building aerospace, robotics, and rigid-body physics systems. It combines physical-dimension checking, 6-DoF data types, deterministic execution, Structure-of-Arrays (SoA) lowering, native JIT or VM execution, replay checkpoints, C ABI generation, and a language server.

<p align="center">
  <img src="public/assets/aistudio/aerotick-cli-preview.png" alt="AeroTick Ultra CLI preview" width="900">
</p>

## What This Project Is

AeroTick is a small programming language, compiler, and runtime for describing and executing state-based simulations. A program is written in a text file ending in `.aero`. The `aeroc` command-line application checks that program, reports unit or type errors, and can run it on the built-in virtual machine or compile it to native code using Cranelift.

The main goal is to catch common modeling mistakes early. For example, the compiler can reject adding a distance to a mass, using a matrix where a vector is expected, or modifying the previous state during a step. It also lowers state into a Structure-of-Arrays representation that is useful for advancing many independent simulation entities.

This repository is a software development toolkit, not a complete flight simulator. It does not provide a graphical editor, 3D visualization, vehicle configuration interface, aerodynamic or engine data, hardware-in-the-loop integration, or certification of a model. The examples demonstrate language features and basic calculations; they should not be treated as validated engineering models.

### A typical workflow

1. Write a `.aero` file containing state, functions, and a system step.
2. Run `aeroc check` to parse the file and verify its dimensions, types, and state updates.
3. Optionally run its inline tests using `aeroc test`.
4. Run the program using the VM or Cranelift JIT, or generate MIR, LLVM IR, or a C ABI header.
5. Use replay checkpoints and hashes when you need to compare or reproduce execution.

## What Is Implemented

The repository is a complete 12-crate Rust workspace with an end-to-end frontend and runtime:

- **Source frontend:** zero-copy Logos lexer, Chumsky parser, source spans, AST, diagnostics, and ariadne rendering.
- **Semantic analysis:** SI dimensional checking, angular units, tensor/6-DoF type checks, state safety, and compile-time allocation, recursion, and loop restrictions.
- **Intermediate representation:** unit-erased MIR, 32-byte-aligned SoA layouts, bounded loops, optimization passes, and cache-line statistics.
- **Backends:** LLVM IR emission, optional native LLVM object generation, Cranelift JIT compilation, and a Rayon Swarm VM.
- **Execution:** `f64` and `Q32.32` fixed-point modes, multi-threaded entities, benchmarks, inline tests, replay capture, and SHA-256 rollback verification.
- **Integration:** generated C11/C++ headers, a C host example, a Godot GDExtension guide, and a JSON-RPC language server over stdio.
- **Examples:** rigid-body integration, a 6-DoF rocket, quadcopter PID control, and invalid-physics diagnostics.
- **Quality:** formatting, strict Clippy, workspace tests, property tests, compile-fail tests, and Linux/macOS/Windows CI.

The list describes code present in the repository; it does not mean every backend is available in every build. The standard build includes Cranelift JIT support. LLVM object emission requires a compatible LLVM installation and an appropriate feature. The JIT currently executes the Float64 path; Fixed64 is a VM arithmetic mode.

## Physical Safety Guarantees

AeroTick catches common simulation defects at compile time:

1. Unit mismatches and incompatible quantities.
2. Invalid `sqrt` or `cbrt` dimensions.
3. Writes or reads from the wrong state buffer inside `step`.
4. Uninitialized `next` fields and unwritten state fields.
5. Heap allocation, recursion, and unbounded loops inside deterministic kernels.
6. Structural mismatches between scalars, vectors, quaternions, matrices, and booleans.

Physical dimensions are erased after semantic analysis, so runtime execution carries no unit metadata or runtime dimensional-cost.

These are compiler checks, not a proof of physical correctness. The compiler cannot tell whether a chosen mass, force, coefficient, coordinate frame, integrator, or control law represents a real vehicle correctly. A successful `check` means the source passed the implemented language checks, not that the simulation is safe for operational use.

## Prerequisites

- Rust stable
- Cargo
- Git

Optional:

- LLVM 18, 19, or 20 for native object emission
- A C11 compiler for the C host example

The workspace uses Rust edition 2024. LLVM and a C compiler are not required to build the normal CLI, run the VM, or execute the workspace test suite.

## Get the Source

```bash
git clone https://github.com/shabbirmai124/AeroTick-Studio.git
cd AeroTick-Studio
cargo build -p aeroc
```

Cargo downloads dependencies during the first build. After that, `cargo run -p aeroc -- ...` builds the CLI if necessary and runs the requested subcommand. The separator `--` tells Cargo that the following arguments belong to `aeroc`.

## Quick Start

```bash
# Format, lint, and test the workspace
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Check example physics programs
cargo run -p aeroc -- check examples/reference_body.aero
cargo run -p aeroc -- check examples/rocket_6dof.aero
cargo run -p aeroc -- check examples/quadcopter_pid.aero
cargo run -p aeroc -- check examples/rocket_6dof.aero --json

# Run built-in test blocks
cargo run -p aeroc -- test examples/rocket_6dof.aero
cargo run -p aeroc -- test examples/quadcopter_pid.aero
```

The commands above are intended to be run from the repository root, because the example paths are relative to that directory. The `check` command does not execute the simulation; it parses and validates the source. The `test` command executes only the `test` blocks declared in the file. `run` advances a system for the requested number of simulation ticks.

To build the CLI once and call it directly afterwards:

```bash
cargo build -p aeroc
./target/debug/aeroc --help
./target/debug/aeroc check examples/reference_body.aero
```

## CLI Workflows

### MIR, LLVM IR, and C ABI

```bash
cargo run -p aeroc -- emit-ir --opt --stats examples/rocket_6dof.aero
cargo run -p aeroc -- emit-ir --llvm examples/reference_body.aero
cargo run -p aeroc -- emit-header examples/reference_body.aero -o aerotick.h
```

### VM and JIT Execution

```bash
cargo run --release -p aeroc -- run examples/reference_body.aero --ticks 1000 --entities 100
cargo run --release -p aeroc -- run examples/rocket_6dof.aero --jit --ticks 1000 --entities 100
cargo run --release -p aeroc -- run examples/reference_body.aero --mode fixed64 --ticks 1000 --threads 4
```

`--jit` selects the Cranelift backend. The default Swarm execution path uses the Rayon VM.

The run options control the execution workload:

- `--ticks` is the number of discrete state updates to perform.
- `--dt` is the fixed duration of each update in seconds. The VM requires this to be finite and greater than zero.
- `--entities` is the number of independent entity states to allocate and advance. The VM clamps a requested count below one to one.
- `--threads` controls the Rayon worker count for VM execution. Small entity counts and one thread use the sequential VM path.
- `--mode f64` selects floating-point VM arithmetic; `--mode fixed64` selects Q32.32 fixed-point VM arithmetic. `--fixed64` is a shorthand for the latter.
- `--jit` selects the Cranelift native kernel instead of the VM. JIT execution is Float64 and does not use the VM's `--mode` selection.

The current CLI executes the first system in the compiled file; it does not offer a system-name selection option. The VM seeds fields using built-in initial-state conventions. A general source-level API for specifying arbitrary initial state is not currently exposed. Consequently, the seed values should not be interpreted as a complete model-specific initialization.

Successful `run` output includes the engine, ticks completed, simulated time, and a SHA-256 hash of the state. If the state has fields named `pos`, `vel`, or `quat`, the command also prints those fields for entity zero. These labels are convenient display conventions, not special language keywords.

### Benchmarks and Replay

```bash
cargo run --release -p aeroc -- bench examples/reference_body.aero --entities 1000 --ticks 1000 --jit --threads 4
cargo run --release -p aeroc -- replay examples/reference_body.aero --ticks 10000 --checkpoint-every 1000 --verify-rollback
```

The benchmark runs the Float64 VM, optionally Fixed64, and optionally the Cranelift JIT. It reports elapsed time and throughput for the requested entities and ticks. When JIT is included, the JIT state hash is compared with the Float64 VM hash. Timing varies by machine, compiler version, build mode, and workload; benchmark output is a measurement rather than a performance promise.

Replay captures the current VM state at the requested interval. `--verify-rollback` restores a captured checkpoint, advances the remaining ticks, and verifies that the final state hash matches the original run. `--out` saves the final checkpoint to a `.aeroreplay` file. Checkpoints use canonical little-endian state bytes and SHA-256 verification. The file contains state and replay metadata, not the source program; use it with a compatible system layout.

### Machine-readable check reports

```bash
cargo run -p aeroc -- check examples/rocket_6dof.aero --json
```

The `--json` option writes a JSON report to standard output. For valid source, the report includes `valid`, `file`, `errors`, `warnings`, `unit_aliases`, `constants`, `states`, `functions`, `systems`, `tests`, and `layouts`. For invalid source, it includes `valid: false`, an error count, and a `diagnostics` array. Diagnostic objects include a code, severity, title, source span, and starting line and column. The process exits successfully only if the input is valid, which lets scripts use the exit status while still parsing the report.

### C header generation

```bash
cargo run -p aeroc -- emit-header examples/reference_body.aero -o aerotick.h
```

Header generation emits the C11/C++-compatible SoA ABI declarations for the compiled program. It describes the interface; it does not by itself generate a linked native library. See `bindings/c_example/` for an example host and `bindings/godot_gdextension/README.md` for notes on Godot integration.

### Formatting

```bash
cargo run -p aeroc -- fmt examples/rocket_6dof.aero --check
cargo run -p aeroc -- fmt examples/rocket_6dof.aero
```

`fmt --check` reports whether the file already matches the formatter output and does not modify it. Without `--check`, `fmt` writes the formatted result back to the file. Review your version-control diff after formatting files that contain your own edits.

### Formatter and Language Server

```bash
cargo run -p aeroc -- fmt --check examples/rocket_6dof.aero
cargo run -p aerotick-lsp
```

The language server communicates using JSON-RPC over stdio. It publishes diagnostics as documents open or change, clears them when documents close, and provides hover information and document symbols. It is an executable server, not an editor plugin: configure an editor or client to launch `cargo run -p aerotick-lsp` (or the built `aerotick-lsp` executable). No editor-specific extension is included here.

Use `cargo run -p aeroc -- --help` for top-level options and `cargo run -p aeroc -- <command> --help` for command-specific options.

## CLI Command Reference

| Command | Purpose |
|---|---|
| `check <file> [--json]` | Parse and semantically validate a source file; optionally emit a JSON report |
| `test <file>` | Execute built-in physics test blocks |
| `emit-ir <file>` | Print MIR or LLVM IR and optional optimization statistics |
| `emit-header <file>` | Generate a C11/C++ ABI header |
| `run <file>` | Execute through the VM or Cranelift JIT |
| `bench <file>` | Measure throughput across entities and ticks |
| `replay <file>` | Create and verify deterministic replay checkpoints |
| `fmt <file>` | Check or format AeroTick source |

For complete flags and defaults, use the built-in help:

```bash
cargo run -p aeroc -- --help
cargo run -p aeroc -- run --help
cargo run -p aeroc -- replay --help
```

## Language Overview

### Declarations and execution model

An AeroTick source file is made from declarations. A `state` declares values retained between simulation ticks. A `system` declares how a state changes on each tick. A `fn` declares a reusable pure function, while a `test` declares assertions that can be run by the CLI. `const` and `unit` declarations provide named values and dimension aliases.

The step signature `step(prev: StateName) -> next: StateName` separates the state read at the beginning of a tick from the state written for the next tick. Treat `prev` as read-only. Assign the fields of `next` that the step needs to produce; the compiler diagnoses unsafe or incomplete state handling. Each entity advances through the same compiled system using its own state slot.

### A complete small example

Save this as `body.aero` in the repository root:

```aero
const GRAVITY: m/s^2 = 9.80665 m/s^2;

state Body {
    position: Vec3<m>;
    velocity: Vec3<m/s>;
}

system Fall(dt: s) {
    step(prev: Body) -> next: Body {
        let gravity: Vec3<m/s^2> = Vec3(0.0 m/s^2, -GRAVITY, 0.0 m/s^2);
        next.position = prev.position + prev.velocity * dt;
        next.velocity = prev.velocity + gravity * dt;
    }
}
```

Try compiling and running it:

```bash
cargo run -p aeroc -- check body.aero
cargo run -p aeroc -- run body.aero --ticks 100 --dt 0.01
```

The type annotations express the intended units: position is a length, velocity is length per time, and `dt` is time. The compiler can therefore check that `velocity * dt` has units of length. This example uses a simple explicit update to illustrate syntax; it is not intended as a validated high-accuracy integrator.

### Units and Constants

```aero
unit Thrust = N;
unit Inertia = kg*m^2;

const G0: m/s^2 = 1.0 g0;
const DRY_MASS: kg = 420.0 kg;
```

Supported dimensions include mass, length, time, current, temperature, amount, luminous intensity, and radians. Unit expressions can be composed by multiplication, division, and integer powers. Aerospace aliases include `km`, `cm`, `mm`, `ft`, `in`, `deg`, `rpm`, `kn`, `kN`, `bar`, `atm`, and `g0`.

Unit aliases name an existing dimension and scale; they do not create a distinct runtime type. Unit metadata is used during semantic analysis and erased before runtime execution. For instance, quantities written using different units are compared using their represented dimensions and conversion scales during compilation.

### 6-DoF Types

- `Vec3<U>`: three-component vector with SIMD padding.
- `Quat`: unit quaternion used for rotation.
- `Mat3<U>`: 3 x 3 tensor/matrix type used for inertia and transformations.
- `Mat4`: 4 x 4 matrix.
- `Scalar<U>`: dimensioned scalar value.

Available operations include dot, cross, norm and normalization; quaternion conjugation, integration and rotation; matrix inversion, transpose, construction and multiplication; and helpers such as `clamp` and `select`. Operand dimensions and structural types are checked by semantic analysis. A quaternion is represented by four values; the type name alone does not prove that user-supplied values are normalized.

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

`step(prev) -> next` uses immutable previous state and a separate next-state buffer. A step must not write into `prev`; it should explicitly assign the values it intends to produce in `next`. The compiler checks reads of uninitialized next-state fields and reports fields that are not assigned.

Pure functions are reusable calculations and cannot recursively call themselves. Deterministic kernels reject heap allocation and unbounded loops. Bounded `for` loops can be used for small, fixed-size work. A static bound does not make an arbitrarily large loop inexpensive, so keep loop bounds appropriate to the workload.

Conditionals can be used to select values based on a condition. This supports ordinary model logic such as switching thrust off at a mass threshold. The compiler checks branch expressions and results for consistent structural and physical types.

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

The frontend and runtime are separated into small Cargo crates so that each stage can be tested independently and reused by the CLI or language server.

In plain language, the lexer turns source text into tokens, the parser builds a syntax tree, and semantic analysis checks names, dimensions, types, and step rules. Lowering converts a valid program into MIR, where source-level units have been erased. The optimizer can simplify MIR instructions, after which a selected backend emits executable code or runs the instructions in the VM.

The VM stores state in field-oriented SoA arrays: values for a field across entities are contiguous in memory. This storage pattern can improve batch processing. The VM supports sequential execution and deterministic chunked parallel execution. Parallel execution writes disjoint entity ranges and is tested against sequential state hashes. The native Cranelift backend compiles the first system to a callable kernel. LLVM IR emission is available separately, with native object generation gated on LLVM support.

### What determinism means here

AeroTick provides deterministic execution goals and tests within its supported runtime paths, including repeatable state hashing and sequential/parallel parity checks. A SHA-256 state hash makes it possible to compare two resulting states; it does not validate the physics or prove that results are identical across every compiler, CPU, LLVM installation, or floating-point configuration. Choose and test the execution backend and numeric mode that fit your own reproducibility requirements.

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
│   ├── aeroc/                     # CLI commands and source compilation pipeline
│   ├── aerotick-abi/              # C11/C++ ABI data types and header emission
│   ├── aerotick-ast/              # Syntax tree data structures
│   ├── aerotick-codegen-cranelift/# Cranelift native JIT backend
│   ├── aerotick-codegen-llvm/     # LLVM IR and optional object-file backend
│   ├── aerotick-lexer/            # Source tokenization and lexical diagnostics
│   ├── aerotick-lsp/              # JSON-RPC language server over stdio
│   ├── aerotick-mir/              # Typed MIR, SoA layouts, optimizer
│   ├── aerotick-parser/           # Syntax parser and parse diagnostics
│   ├── aerotick-sema/             # Types, dimensions, symbol checks, step safety
│   ├── aerotick-span/             # Source spans, diagnostics, source map
│   └── aerotick-vm/               # SoA execution, replay checkpoints, tests
├── bindings/
│   ├── c_example/                 # C host integration example
│   └── godot_gdextension/         # Godot GDExtension integration notes
├── docs/
│   └── terminal-preview.html      # HTML terminal/CLI preview
├── examples/
│   ├── reference_body.aero        # Basic body-state integration example
│   ├── rocket_6dof.aero           # Rocket state, math, and inline tests
│   ├── quadcopter_pid.aero        # Quadcopter/PID-oriented example
│   └── invalid_physics.aero       # Deliberately invalid source for diagnostics
├── public/assets/                 # Images used by project documentation
├── Cargo.toml                     # Workspace members and shared dependencies
├── Cargo.lock                     # Locked dependency versions
└── LICENSE                        # MIT license text
```

Use the crate whose responsibility matches the work: the lexer and parser handle source input, `aerotick-sema` handles type and unit rules, `aerotick-mir` handles lowering and optimization, and the VM and code-generation crates provide execution or output backends. `aeroc` wires these components together for end users.

## Native LLVM Backend

LLVM support is feature-gated. Select the LLVM version matching your installed toolchain:

```bash
cargo run -p aeroc --features llvm18 -- emit-ir --llvm examples/reference_body.aero
cargo run -p aeroc --features llvm19 -- emit-ir --llvm examples/reference_body.aero
cargo run -p aeroc --features llvm20 -- emit-ir --llvm examples/reference_body.aero
```

Exact LLVM availability depends on the host and the compiled inkwell feature configuration.

## CI

GitHub Actions runs formatting, Clippy with warnings denied, the complete workspace tests, and core CLI smoke tests on Linux, macOS, and Windows.

## Author

Created and maintained by [Md Shabbir Mia](mailto:shabbirmia520@gmail.com).

## License

AeroTick Ultra is licensed under the [MIT License](LICENSE).