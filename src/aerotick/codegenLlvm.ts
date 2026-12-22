import { MirInst, MirProgram, MirSystem, MirType } from "./mir.js";

function fmtLlvmF64(value: number): string {
  if (!Number.isFinite(value)) return "0.0";
  const s = String(value);
  if (s.includes(".") || s.includes("e") || s.includes("E")) return s;
  return `${s}.0`;
}

function llvmTy(mt: MirType): [string, number] {
  switch (mt) {
    case "vec3_simd4":
    case "quat_simd4":
      return ["<4 x double>", 32];
    case "mat3_simd12":
      return ["[3 x <4 x double>]", 32];
    case "mat4_simd16":
      return ["[4 x <4 x double>]", 32];
    case "bool":
      return ["i1", 1];
    default:
      return ["double", 8];
  }
}

function typeSuffix(mt: MirType): string {
  switch (mt) {
    case "f64": return "f64";
    case "vec3_simd4": return "vec3";
    case "quat_simd4": return "quat";
    case "mat3_simd12": return "mat3";
    case "mat4_simd16": return "mat4";
    case "bool": return "i1";
  }
}

export function emitLlvmIr(mir: MirProgram): string {
  const header: string[] = [
    '; ModuleID = "aerotick_ultra_v2"',
    '; Target: deterministic IEEE-754 (fp-contract=off, no fast-math, align 32 SIMD4)',
    'target datalayout = "e-m:e-p270:32:32-p271:32:32-p272:64:64-i64:64-f80:128-n8:16:32:64-S128"',
    "",
  ];
  for (const l of mir.layouts) {
    header.push(`%struct.${l.stateName}_SoA = type { ${l.fields.map(() => "ptr").join(", ")} }`);
  }
  header.push("");

  const decls = new Set<string>();
  const body: string[] = [];

  for (const sys of mir.systems) {
    const lower = sys.name.toLowerCase();
    body.push(
      `define void @aerotick_step_batch_${lower}(ptr noalias readonly align 32 %prev, ptr noalias writeonly align 32 %next, i64 %count, double %${sys.dtParam}) #0 {`,
      "entry:",
      "  %cmp0 = icmp eq i64 %count, 0",
      "  br i1 %cmp0, label %exit, label %loop",
      "",
      "loop:",
      "  %idx = phi i64 [ 0, %entry ], [ %idx.next, %loop.latch ]",
    );
    const ctx = { counter: 0, regTypes: new Map<string, MirType>(), rename: new Map<string, string>() };
    emitInsts(sys.insts, sys, mir, ctx, decls, body, "");
    body.push(
      "  br label %loop.latch",
      "",
      "loop.latch:",
      "  %idx.next = add nuw nsw i64 %idx, 1",
      "  %done = icmp eq i64 %idx.next, %count",
      "  br i1 %done, label %exit, label %loop, !llvm.loop !1",
      "",
      "exit:",
      "  ret void",
      "}",
      "",
      `define void @aerotick_step_${lower}(ptr noalias readonly align 32 %prev, ptr noalias writeonly align 32 %next, i64 %count, double %${sys.dtParam}) #0 {`,
      "entry:",
      `  call void @aerotick_step_batch_${lower}(ptr noalias readonly align 32 %prev, ptr noalias writeonly align 32 %next, i64 %count, double %${sys.dtParam})`,
      "  ret void",
      "}",
      "",
    );
  }

  const sortedDecls = [...decls].sort();
  if (sortedDecls.length > 0) {
    header.push(...sortedDecls, "");
  }
  header.push(
    ...body,
    'attributes #0 = { nounwind "fp-contract"="off" "no-infs-fp-math"="false" "no-nans-fp-math"="false" "approx-func-fp-math"="false" "unsafe-fp-math"="false" }',
    "!1 = distinct !{!1, !2}",
    '!2 = !{!"llvm.loop.vectorize.enable", i1 true}',
  );
  return header.join("\n");
}

function emitInsts(
  insts: MirInst[],
  sys: MirSystem,
  mir: MirProgram,
  ctx: { counter: number; regTypes: Map<string, MirType>; rename: Map<string, string> },
  decls: Set<string>,
  out: string[],
  suffix: string,
): void {
  const layout = mir.layouts.find((l) => l.stateName === sys.stateName);
  const fieldIndex = (name: string) => Math.max(0, layout?.fields.findIndex((f) => f.name === name) ?? 0);
  const resReg = (r: string) => ctx.rename.get(r) ?? r;
  const freshDst = (d: string) => {
    if (!suffix) return d;
    const nd = `${d}_${suffix}`;
    ctx.rename.set(d, nd);
    return nd;
  };

  for (const inst of insts) {
    switch (inst.kind) {
      case "ConstF64": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, "f64");
        out.push(`  ${d} = fadd double 0.0, ${fmtLlvmF64(inst.value)}`);
        break;
      }
      case "ConstVec3": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, "vec3_simd4");
        out.push(
          `  ${d}_0 = insertelement <4 x double> poison, double ${resReg(inst.x)}, i32 0`,
          `  ${d}_1 = insertelement <4 x double> ${d}_0, double ${resReg(inst.y)}, i32 1`,
          `  ${d}_2 = insertelement <4 x double> ${d}_1, double ${resReg(inst.z)}, i32 2`,
          `  ${d} = insertelement <4 x double> ${d}_2, double 0.0, i32 3`,
        );
        break;
      }
      case "ConstQuat": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, "quat_simd4");
        out.push(
          `  ${d}_0 = insertelement <4 x double> poison, double ${resReg(inst.w)}, i32 0`,
          `  ${d}_1 = insertelement <4 x double> ${d}_0, double ${resReg(inst.x)}, i32 1`,
          `  ${d}_2 = insertelement <4 x double> ${d}_1, double ${resReg(inst.y)}, i32 2`,
          `  ${d} = insertelement <4 x double> ${d}_2, double ${resReg(inst.z)}, i32 3`,
        );
        break;
      }
      case "ConstMat3": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, "mat3_simd12");
        decls.add("declare [3 x <4 x double>] @aerotick_mat3_pack(double, double, double, double, double, double, double, double, double)");
        out.push(`  ${d} = call [3 x <4 x double>] @aerotick_mat3_pack(${inst.elems.map((e) => `double ${resReg(e)}`).join(", ")})`);
        break;
      }
      case "LoadParam": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, "f64");
        out.push(`  ${d} = fadd double 0.0, %${inst.name}`);
        break;
      }
      case "LoadSoA": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, inst.mirType);
        const [ty, align] = llvmTy(inst.mirType);
        const c = ctx.counter++;
        const buf = inst.isNext ? "%next" : "%prev";
        out.push(
          `  %p_${c} = getelementptr inbounds %struct.${inst.state}_SoA, ptr ${buf}, i32 0, i32 ${fieldIndex(inst.field)}`,
          `  %b_${c} = load ptr, ptr %p_${c}, align 8`,
          `  %g_${c} = getelementptr inbounds ${ty}, ptr %b_${c}, i64 %idx`,
          `  ${d} = load ${ty}, ptr %g_${c}, align ${align}`,
        );
        break;
      }
      case "StoreSoA": {
        const [ty, align] = llvmTy(inst.mirType);
        const c = ctx.counter++;
        out.push(
          `  %p_${c} = getelementptr inbounds %struct.${inst.state}_SoA, ptr %next, i32 0, i32 ${fieldIndex(inst.field)}`,
          `  %b_${c} = load ptr, ptr %p_${c}, align 8`,
          `  %g_${c} = getelementptr inbounds ${ty}, ptr %b_${c}, i64 %idx`,
          `  store ${ty} ${resReg(inst.src)}, ptr %g_${c}, align ${align}`,
        );
        break;
      }
      case "VecExtract": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, "f64");
        out.push(`  ${d} = extractelement <4 x double> ${resReg(inst.vec)}, i32 ${inst.lane}`);
        break;
      }
      case "Select": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, inst.mirType);
        const [ty] = llvmTy(inst.mirType);
        out.push(`  ${d} = select i1 ${resReg(inst.cond)}, ${ty} ${resReg(inst.thenVal)}, ${ty} ${resReg(inst.elseVal)}`);
        break;
      }
      case "UnaryNeg": {
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, inst.mirType);
        const [ty] = llvmTy(inst.mirType);
        if (inst.mirType === "mat3_simd12") {
          decls.add("declare [3 x <4 x double>] @aerotick_det_mat3_neg([3 x <4 x double>])");
          out.push(`  ${d} = call [3 x <4 x double>] @aerotick_det_mat3_neg([3 x <4 x double>] ${resReg(inst.src)})`);
        } else {
          out.push(`  ${d} = fneg ${ty} ${resReg(inst.src)}`);
        }
        break;
      }
      case "BinOp": {
        const rl = resReg(inst.lhs);
        const rr = resReg(inst.rhs);
        const lt = ctx.regTypes.get(rl) ?? "f64";
        const rt = ctx.regTypes.get(rr) ?? "f64";
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, inst.mirType);
        if (inst.op === "Pow") {
          decls.add("declare double @llvm.pow.f64(double, double)");
          out.push(`  ${d} = call double @llvm.pow.f64(double ${rl}, double ${rr})`);
          break;
        }
        if (inst.op === "Mul" && lt === "quat_simd4" && rt === "quat_simd4") {
          decls.add("declare <4 x double> @aerotick_det_quat_mul(<4 x double>, <4 x double>)");
          out.push(`  ${d} = call <4 x double> @aerotick_det_quat_mul(<4 x double> ${rl}, <4 x double> ${rr})`);
          break;
        }
        if (inst.op === "Mul" && lt === "mat3_simd12" && rt === "vec3_simd4") {
          decls.add("declare <4 x double> @aerotick_det_mat3_mul_vec3([3 x <4 x double>], <4 x double>)");
          out.push(`  ${d} = call <4 x double> @aerotick_det_mat3_mul_vec3([3 x <4 x double>] ${rl}, <4 x double> ${rr})`);
          break;
        }
        if (inst.mirType === "mat3_simd12") {
          const opName = inst.op === "Add" ? "add" : inst.op === "Sub" ? "sub" : inst.op === "Mul" ? "mul" : "div";
          const sym = `@aerotick_det_mat3_${opName}_${typeSuffix(lt)}_${typeSuffix(rt)}`;
          decls.add(`declare [3 x <4 x double>] ${sym}(${llvmTy(lt)[0]}, ${llvmTy(rt)[0]})`);
          out.push(`  ${d} = call [3 x <4 x double>] ${sym}(${llvmTy(lt)[0]} ${rl}, ${llvmTy(rt)[0]} ${rr})`);
          break;
        }
        const isCmp = ["Eq", "Ne", "Lt", "Le", "Gt", "Ge"].includes(inst.op);
        const opMir = isCmp ? lt : inst.mirType;
        const [ty] = llvmTy(opMir);
        let lOp = rl;
        let rOp = rr;
        if (opMir === "vec3_simd4" || opMir === "quat_simd4") {
          if (lt === "f64") {
            const c = ctx.counter++;
            out.push(
              `  %splat_ins_${c} = insertelement <4 x double> poison, double ${lOp}, i32 0`,
              `  %splat_${c} = shufflevector <4 x double> %splat_ins_${c}, <4 x double> poison, <4 x i32> zeroinitializer`,
            );
            lOp = `%splat_${c}`;
          }
          if (rt === "f64") {
            const c = ctx.counter++;
            out.push(
              `  %splat_ins_${c} = insertelement <4 x double> poison, double ${rOp}, i32 0`,
              `  %splat_${c} = shufflevector <4 x double> %splat_ins_${c}, <4 x double> poison, <4 x i32> zeroinitializer`,
            );
            rOp = `%splat_${c}`;
          }
        }
        const map: Record<string, string> = {
          Add: "fadd",
          Sub: "fsub",
          Mul: "fmul",
          Div: "fdiv",
          Eq: "fcmp oeq",
          Ne: "fcmp one",
          Lt: "fcmp olt",
          Le: "fcmp ole",
          Gt: "fcmp ogt",
          Ge: "fcmp oge",
        };
        out.push(`  ${d} = ${map[inst.op]} ${ty} ${lOp}, ${rOp} ; strict IEEE-754`);
        break;
      }
      case "Call": {
        const args = inst.args.map((a) => {
          const ra = resReg(a);
          return [ra, ctx.regTypes.get(ra) ?? inst.mirType] as [string, MirType];
        });
        const d = freshDst(inst.dst);
        ctx.regTypes.set(d, inst.mirType);
        const [ty] = llvmTy(inst.mirType);
        const poly = ["abs", "min", "max", "clamp", "norm", "select"].includes(inst.intrinsic);
        const sigSuf = poly ? `_${args.map(([, t]) => typeSuffix(t)).join("_")}` : "";
        const sym = `@aerotick_det_${inst.intrinsic}${sigSuf}`;
        decls.add(`declare ${ty} ${sym}(${args.map(([, t]) => llvmTy(t)[0]).join(", ")})`);
        out.push(`  ${d} = call ${ty} ${sym}(${args.map(([a, t]) => `${llvmTy(t)[0]} ${a}`).join(", ")})`);
        break;
      }
      case "ForLoop": {
        out.push(`  ; bounded loop ${inst.varName} in ${inst.start}..${inst.end}`);
        const loopId = ctx.counter++;
        for (let iter = inst.start; iter < inst.end; iter++) {
          const sfx = suffix ? `${suffix}_l${loopId}_${iter}` : `l${loopId}_${iter}`;
          const saved = new Map(ctx.rename);
          emitInsts(inst.body, sys, mir, ctx, decls, out, sfx);
          ctx.rename = saved;
        }
        break;
      }
      case "Branch": {
        const c = ctx.counter++;
        const elseLbl = inst.elseInsts ? `else_${c}` : `merge_${c}`;
        out.push(`  br i1 ${resReg(inst.cond)}, label %then_${c}, label %${elseLbl}`, `then_${c}:`);
        emitInsts(inst.thenInsts, sys, mir, ctx, decls, out, suffix);
        out.push(`  br label %merge_${c}`);
        if (inst.elseInsts) {
          out.push(`else_${c}:`);
          emitInsts(inst.elseInsts, sys, mir, ctx, decls, out, suffix);
          out.push(`  br label %merge_${c}`);
        }
        out.push(`merge_${c}:`);
        break;
      }
    }
  }
}
