import { BinOp } from "./ast.js";
import { HirExpr, HirFn, HirProgram, HirStmt, ValueType } from "./sema.js";

export type MirType = "f64" | "vec3_simd4" | "quat_simd4" | "mat3_simd12" | "mat4_simd16" | "bool";

export interface SoAFieldLayout {
  name: string;
  mirType: MirType;
  lanes: number;
  activeLanes: number;
  descriptorOffsetBytes: number;
  bytesPerEntity: number;
  alignmentBytes: number;
  paddingBytesPerEntity: number;
}

export interface SoAStateLayout {
  stateName: string;
  fields: SoAFieldLayout[];
  totalBytesPerEntity: number;
  totalPaddingBytesPerEntity: number;
}

export function cacheLines64b(l: SoAStateLayout): number {
  return l.totalBytesPerEntity === 0 ? 0 : Math.ceil(l.totalBytesPerEntity / 64);
}

export function cacheLineUtilPct(l: SoAStateLayout): number {
  const lines = cacheLines64b(l);
  if (lines === 0) return 100;
  const active = l.fields.reduce((acc, f) => acc + f.activeLanes * 8, 0);
  return (active / (lines * 64)) * 100;
}

export function columnarBytesPerEntity(l: SoAStateLayout): number {
  return l.fields.reduce((acc, f) => acc + f.activeLanes * 8, 0);
}

export function columnarFootprintAt(l: SoAStateLayout, entities: number): number {
  const count = Math.max(1, entities);
  let total = 0;
  for (const f of l.fields) {
    // Each scalar component sits in its own contiguous Vec<f64> / &[f64] slice
    total += f.activeLanes * count * 8;
  }
  return total;
}

export function paddedFootprintAt(l: SoAStateLayout, entities: number): number {
  const count = Math.max(1, entities);
  return cacheLines64b(l) * 64 * count;
}

export function columnarSavingsSummary(l: SoAStateLayout, entities = 64): string {
  const payload = columnarBytesPerEntity(l);
  const padBytes = l.totalPaddingBytesPerEntity;
  if (padBytes === 0) {
    return `${payload} B/entity active payload (0 B internal pad, 100.0% columnar)`;
  }
  const slack = cacheLines64b(l) * 64 - l.totalBytesPerEntity;
  const colTotal = columnarFootprintAt(l, entities);
  const padTotal = paddedFootprintAt(l, entities);
  const padSaved = padBytes * entities;
  const totalSaved = padTotal - colTotal;
  return `columnar SoA saves ${padBytes} B pad + ${slack} B slack/entity (${entities} ent: ${colTotal.toLocaleString("en-US")} B vs ${padTotal.toLocaleString("en-US")} B, -${padSaved.toLocaleString("en-US")} B pad / -${totalSaved.toLocaleString("en-US")} B total, 100.0% util)`;
}

export type MirInst =
  | { kind: "ConstF64"; dst: string; value: number }
  | { kind: "ConstVec3"; dst: string; x: string; y: string; z: string }
  | { kind: "ConstQuat"; dst: string; w: string; x: string; y: string; z: string }
  | { kind: "ConstMat3"; dst: string; elems: string[] }
  | { kind: "LoadParam"; dst: string; name: string }
  | { kind: "LoadSoA"; dst: string; state: string; field: string; isNext: boolean; mirType: MirType }
  | { kind: "StoreSoA"; state: string; field: string; src: string; mirType: MirType }
  | { kind: "VecExtract"; dst: string; vec: string; lane: number }
  | { kind: "Select"; dst: string; cond: string; thenVal: string; elseVal: string; mirType: MirType }
  | { kind: "UnaryNeg"; dst: string; src: string; mirType: MirType }
  | { kind: "BinOp"; dst: string; op: BinOp; lhs: string; rhs: string; mirType: MirType }
  | { kind: "Call"; dst: string; intrinsic: string; args: string[]; mirType: MirType }
  | { kind: "ForLoop"; varName: string; start: number; end: number; body: MirInst[] }
  | { kind: "Branch"; cond: string; thenInsts: MirInst[]; elseInsts?: MirInst[] };

export interface MirFn {
  name: string;
  params: Array<[string, MirType]>;
  returnType: MirType;
  insts: MirInst[];
  retReg?: string;
}

export interface MirSystem {
  name: string;
  dtParam: string;
  stateName: string;
  insts: MirInst[];
}

export interface MirTest {
  name: string;
  insts: MirInst[];
}

export interface MirOptStats {
  beforeInstCount: number;
  afterInstCount: number;
  foldedConstants: number;
  inlinedCalls: number;
  unrolledLoops: number;
  cseEliminated: number;
  dceEliminated: number;
}

export interface MirProgram {
  layouts: SoAStateLayout[];
  functions: MirFn[];
  systems: MirSystem[];
  tests: MirTest[];
  optStats: MirOptStats;
}

function inferMirType(ty: ValueType): MirType {
  switch (ty.kind) {
    case "Vec3": return "vec3_simd4";
    case "Quat": return "quat_simd4";
    case "Mat3": return "mat3_simd12";
    case "Mat4": return "mat4_simd16";
    case "Bool": return "bool";
    default: return "f64";
  }
}

function instDst(inst: MirInst): string | undefined {
  if (inst.kind === "StoreSoA" || inst.kind === "ForLoop" || inst.kind === "Branch") return undefined;
  return inst.dst;
}

function setInstDst(inst: MirInst, dst: string): void {
  if (inst.kind !== "StoreSoA" && inst.kind !== "ForLoop" && inst.kind !== "Branch") {
    inst.dst = dst;
  }
}

function instUses(inst: MirInst): string[] {
  switch (inst.kind) {
    case "ConstF64":
    case "LoadParam":
    case "LoadSoA":
    case "ForLoop":
    case "Branch":
      return [];
    case "ConstVec3": return [inst.x, inst.y, inst.z];
    case "ConstQuat": return [inst.w, inst.x, inst.y, inst.z];
    case "ConstMat3": return [...inst.elems];
    case "StoreSoA": return [inst.src];
    case "VecExtract": return [inst.vec];
    case "Select": return [inst.cond, inst.thenVal, inst.elseVal];
    case "UnaryNeg": return [inst.src];
    case "BinOp": return [inst.lhs, inst.rhs];
    case "Call": return [...inst.args];
  }
}

function remapUses(inst: MirInst, resolve: (r: string) => string): MirInst {
  switch (inst.kind) {
    case "ConstVec3": return { ...inst, x: resolve(inst.x), y: resolve(inst.y), z: resolve(inst.z) };
    case "ConstQuat": return { ...inst, w: resolve(inst.w), x: resolve(inst.x), y: resolve(inst.y), z: resolve(inst.z) };
    case "ConstMat3": return { ...inst, elems: inst.elems.map(resolve) };
    case "StoreSoA": return { ...inst, src: resolve(inst.src) };
    case "VecExtract": return { ...inst, vec: resolve(inst.vec) };
    case "Select": return { ...inst, cond: resolve(inst.cond), thenVal: resolve(inst.thenVal), elseVal: resolve(inst.elseVal) };
    case "UnaryNeg": return { ...inst, src: resolve(inst.src) };
    case "BinOp": return { ...inst, lhs: resolve(inst.lhs), rhs: resolve(inst.rhs) };
    case "Call": return { ...inst, args: inst.args.map(resolve) };
    case "Branch":
      return {
        ...inst,
        cond: resolve(inst.cond),
        thenInsts: inst.thenInsts.map((i) => remapUses(i, resolve)),
        elseInsts: inst.elseInsts?.map((i) => remapUses(i, resolve)),
      };
    default: return { ...inst };
  }
}

function renameInst(inst: MirInst, prefix: string, rename: Map<string, string>): MirInst {
  const mapUse = (r: string) => rename.get(r) ?? `%${prefix}${r.replace(/^%/, "")}`;
  const mapDst = (d: string) => {
    const nd = `%${prefix}${d.replace(/^%/, "")}`;
    rename.set(d, nd);
    return nd;
  };
  switch (inst.kind) {
    case "ConstF64": return { kind: "ConstF64", dst: mapDst(inst.dst), value: inst.value };
    case "ConstVec3": {
      const x = mapUse(inst.x), y = mapUse(inst.y), z = mapUse(inst.z);
      return { kind: "ConstVec3", dst: mapDst(inst.dst), x, y, z };
    }
    case "ConstQuat": {
      const w = mapUse(inst.w), x = mapUse(inst.x), y = mapUse(inst.y), z = mapUse(inst.z);
      return { kind: "ConstQuat", dst: mapDst(inst.dst), w, x, y, z };
    }
    case "ConstMat3": {
      const elems = inst.elems.map(mapUse);
      return { kind: "ConstMat3", dst: mapDst(inst.dst), elems };
    }
    case "LoadParam": return { kind: "LoadParam", dst: mapDst(inst.dst), name: inst.name };
    case "LoadSoA": return { ...inst, dst: mapDst(inst.dst) };
    case "StoreSoA": return { ...inst, src: mapUse(inst.src) };
    case "VecExtract": {
      const vec = mapUse(inst.vec);
      return { kind: "VecExtract", dst: mapDst(inst.dst), vec, lane: inst.lane };
    }
    case "Select": {
      const cond = mapUse(inst.cond), thenVal = mapUse(inst.thenVal), elseVal = mapUse(inst.elseVal);
      return { ...inst, dst: mapDst(inst.dst), cond, thenVal, elseVal };
    }
    case "UnaryNeg": {
      const src = mapUse(inst.src);
      return { ...inst, dst: mapDst(inst.dst), src };
    }
    case "BinOp": {
      const lhs = mapUse(inst.lhs), rhs = mapUse(inst.rhs);
      return { ...inst, dst: mapDst(inst.dst), lhs, rhs };
    }
    case "Call": {
      const args = inst.args.map(mapUse);
      return { ...inst, dst: mapDst(inst.dst), args };
    }
    case "ForLoop":
      return { ...inst, body: inst.body.map((b) => renameInst(b, prefix, rename)) };
    case "Branch":
      return {
        kind: "Branch",
        cond: mapUse(inst.cond),
        thenInsts: inst.thenInsts.map((b) => renameInst(b, prefix, rename)),
        elseInsts: inst.elseInsts?.map((b) => renameInst(b, prefix, rename)),
      };
  }
}

function countInsts(insts: MirInst[]): number {
  let total = 0;
  for (const i of insts) {
    total++;
    if (i.kind === "ForLoop") total += countInsts(i.body);
    else if (i.kind === "Branch") {
      total += countInsts(i.thenInsts);
      if (i.elseInsts) total += countInsts(i.elseInsts);
    }
  }
  return total;
}

function passInlineFns(
  insts: MirInst[],
  fnMap: Map<string, MirFn>,
  uid: { n: number },
  stats: MirOptStats,
): MirInst[] {
  const out: MirInst[] = [];
  const aliases = new Map<string, string>();
  const resolve = (r: string): string => {
    let cur = r;
    while (aliases.has(cur)) {
      const next = aliases.get(cur)!;
      if (next === cur) break;
      cur = next;
    }
    return cur;
  };

  for (const raw of insts) {
    const inst = remapUses(raw, resolve);
    if (inst.kind === "Call" && fnMap.has(inst.intrinsic)) {
      const func = fnMap.get(inst.intrinsic)!;
      stats.inlinedCalls++;
      const prefix = `_inl${uid.n++}_`;
      const rename = new Map<string, string>();
      for (let i = 0; i < func.params.length && i < inst.args.length; i++) {
        rename.set(`%arg_${func.params[i][0]}`, inst.args[i]);
      }
      const inlinedBody = passInlineFns(func.insts, fnMap, uid, stats);
      for (const bi of inlinedBody) out.push(renameInst(bi, prefix, rename));
      if (func.retReg) {
        const mappedRet = rename.get(func.retReg) ?? `%${prefix}${func.retReg.replace(/^%/, "")}`;
        const last = out[out.length - 1];
        if (last && instDst(last) === mappedRet) {
          setInstDst(last, inst.dst);
        } else {
          aliases.set(inst.dst, mappedRet);
        }
      }
      continue;
    }
    if (inst.kind === "ForLoop") {
      out.push({ ...inst, body: passInlineFns(inst.body, fnMap, uid, stats) });
    } else if (inst.kind === "Branch") {
      out.push({
        ...inst,
        thenInsts: passInlineFns(inst.thenInsts, fnMap, uid, stats),
        elseInsts: inst.elseInsts ? passInlineFns(inst.elseInsts, fnMap, uid, stats) : undefined,
      });
    } else {
      out.push(inst);
    }
  }
  return out;
}

function passUnrollLoops(insts: MirInst[], uid: { n: number }, stats: MirOptStats): MirInst[] {
  const out: MirInst[] = [];
  for (const inst of insts) {
    if (inst.kind === "ForLoop") {
      stats.unrolledLoops++;
      const expanded = passUnrollLoops(inst.body, uid, stats);
      for (let iter = inst.start; iter < inst.end; iter++) {
        const prefix = `_unr${uid.n++}_`;
        const rename = new Map<string, string>();
        const idxReg = `%${prefix}${inst.varName}`;
        out.push({ kind: "ConstF64", dst: idxReg, value: iter });
        rename.set(`%loop_${inst.varName}`, idxReg);
        for (const bi of expanded) out.push(renameInst(bi, prefix, rename));
      }
    } else if (inst.kind === "Branch") {
      out.push({
        ...inst,
        thenInsts: passUnrollLoops(inst.thenInsts, uid, stats),
        elseInsts: inst.elseInsts ? passUnrollLoops(inst.elseInsts, uid, stats) : undefined,
      });
    } else {
      out.push(inst);
    }
  }
  return out;
}

function passConstFold(insts: MirInst[], stats: MirOptStats): MirInst[] {
  const consts = new Map<string, number>();
  const out: MirInst[] = [];
  for (const inst of insts) {
    if (inst.kind === "ConstF64") {
      consts.set(inst.dst, inst.value);
      out.push(inst);
    } else if (inst.kind === "UnaryNeg" && inst.mirType === "f64" && consts.has(inst.src)) {
      const folded = -consts.get(inst.src)!;
      consts.set(inst.dst, folded);
      stats.foldedConstants++;
      out.push({ kind: "ConstF64", dst: inst.dst, value: folded });
    } else if (
      inst.kind === "BinOp" &&
      (inst.mirType === "f64" || inst.mirType === "bool") &&
      consts.has(inst.lhs) &&
      consts.has(inst.rhs)
    ) {
      const l = consts.get(inst.lhs)!;
      const r = consts.get(inst.rhs)!;
      let res = 0;
      switch (inst.op) {
        case "Add": res = l + r; break;
        case "Sub": res = l - r; break;
        case "Mul": res = l * r; break;
        case "Div": res = r === 0 ? 0 : l / r; break;
        case "Pow": res = Math.pow(l, r); break;
        case "Eq": res = l === r ? 1 : 0; break;
        case "Ne": res = l !== r ? 1 : 0; break;
        case "Lt": res = l < r ? 1 : 0; break;
        case "Le": res = l <= r ? 1 : 0; break;
        case "Gt": res = l > r ? 1 : 0; break;
        case "Ge": res = l >= r ? 1 : 0; break;
      }
      consts.set(inst.dst, res);
      stats.foldedConstants++;
      out.push({ kind: "ConstF64", dst: inst.dst, value: res });
    } else if (inst.kind === "Call" && inst.mirType === "f64" && inst.args.every((a) => consts.has(a))) {
      const vals = inst.args.map((a) => consts.get(a)!);
      let folded: number | undefined;
      if (inst.intrinsic === "sqrt" && vals.length === 1) folded = Math.sqrt(Math.max(0, vals[0]));
      else if (inst.intrinsic === "cbrt" && vals.length === 1) folded = Math.cbrt(vals[0]);
      else if (inst.intrinsic === "sin" && vals.length === 1) folded = Math.sin(vals[0]);
      else if (inst.intrinsic === "cos" && vals.length === 1) folded = Math.cos(vals[0]);
      else if (inst.intrinsic === "tan" && vals.length === 1) folded = Math.tan(vals[0]);
      else if (inst.intrinsic === "atan2" && vals.length === 2) folded = Math.atan2(vals[0], vals[1]);
      else if (inst.intrinsic === "abs" && vals.length === 1) folded = Math.abs(vals[0]);
      else if (inst.intrinsic === "min" && vals.length === 2) folded = Math.min(vals[0], vals[1]);
      else if (inst.intrinsic === "max" && vals.length === 2) folded = Math.max(vals[0], vals[1]);
      else if (inst.intrinsic === "clamp" && vals.length === 3) folded = Math.min(vals[2], Math.max(vals[1], vals[0]));
      if (folded !== undefined) {
        consts.set(inst.dst, folded);
        stats.foldedConstants++;
        out.push({ kind: "ConstF64", dst: inst.dst, value: folded });
      } else {
        out.push(inst);
      }
    } else if (inst.kind === "Branch") {
      out.push({
        ...inst,
        thenInsts: passConstFold(inst.thenInsts, stats),
        elseInsts: inst.elseInsts ? passConstFold(inst.elseInsts, stats) : undefined,
      });
    } else {
      out.push(inst);
    }
  }
  return out;
}

function passCse(insts: MirInst[], stats: MirOptStats): MirInst[] {
  const table = new Map<string, string>();
  const alias = new Map<string, string>();
  const out: MirInst[] = [];
  const resolve = (r: string) => alias.get(r) ?? r;
  for (const inst of insts) {
    const rw = remapUses(inst, resolve);
    let key: string | undefined;
    if (rw.kind === "ConstF64") key = `const:${Object.is(rw.value, -0) ? "-0" : rw.value}`;
    else if (rw.kind === "LoadParam") key = `param:${rw.name}`;
    else if (rw.kind === "LoadSoA" && !rw.isNext) key = `load_prev:${rw.state}.${rw.field}`;
    else if (rw.kind === "VecExtract") key = `extract:${rw.vec}:${rw.lane}`;
    else if (rw.kind === "UnaryNeg") key = `neg:${rw.mirType}:${rw.src}`;
    else if (rw.kind === "BinOp") key = `bin:${rw.op}:${rw.mirType}:${rw.lhs}:${rw.rhs}`;
    const dst = instDst(rw);
    if (key && dst) {
      const existing = table.get(key);
      if (existing) {
        alias.set(dst, existing);
        stats.cseEliminated++;
        continue;
      }
      table.set(key, dst);
    }
    out.push(rw);
  }
  return out;
}

function collectRoots(insts: MirInst[], used: Set<string>): void {
  for (const inst of insts) {
    if (inst.kind === "StoreSoA") used.add(inst.src);
    else if (inst.kind === "Call" && inst.intrinsic === "assert_approx") {
      for (const a of inst.args) used.add(a);
    } else if (inst.kind === "Branch") {
      used.add(inst.cond);
      collectRoots(inst.thenInsts, used);
      if (inst.elseInsts) collectRoots(inst.elseInsts, used);
    } else if (inst.kind === "ForLoop") collectRoots(inst.body, used);
  }
}

function passDce(insts: MirInst[], stats: MirOptStats): MirInst[] {
  const used = new Set<string>();
  collectRoots(insts, used);
  let changed = true;
  while (changed) {
    changed = false;
    for (const inst of insts) {
      const sideEff =
        inst.kind === "StoreSoA" ||
        inst.kind === "Branch" ||
        inst.kind === "ForLoop" ||
        (inst.kind === "Call" && inst.intrinsic === "assert_approx");
      const dst = instDst(inst);
      if (sideEff || (dst !== undefined && used.has(dst))) {
        for (const u of instUses(inst)) {
          if (!used.has(u)) {
            used.add(u);
            changed = true;
          }
        }
      }
    }
  }
  const out: MirInst[] = [];
  for (const inst of insts) {
    const keep =
      inst.kind === "StoreSoA" ||
      inst.kind === "Branch" ||
      inst.kind === "ForLoop" ||
      (inst.kind === "Call" && (inst.intrinsic === "assert_approx" || used.has(inst.dst))) ||
      instDst(inst) === undefined ||
      used.has(instDst(inst)!);
    if (keep) {
      if (inst.kind === "Branch") {
        out.push({
          ...inst,
          thenInsts: passDce(inst.thenInsts, stats),
          elseInsts: inst.elseInsts ? passDce(inst.elseInsts, stats) : undefined,
        });
      } else {
        out.push(inst);
      }
    } else {
      stats.dceEliminated++;
    }
  }
  return out;
}

function lowerExpr(
  e: HirExpr,
  consts: Map<string, number>,
  locals: Map<string, string>,
  counter: { n: number },
  out: MirInst[],
): string {
  const nextReg = () => `%r${counter.n++}`;
  switch (e.kind) {
    case "Number": {
      const dst = nextReg();
      out.push({ kind: "ConstF64", dst, value: e.value });
      return dst;
    }
    case "ConstRef": {
      const dst = nextReg();
      out.push({ kind: "ConstF64", dst, value: consts.get(e.name) ?? 0 });
      return dst;
    }
    case "LocalRef":
      return locals.get(e.name) ?? "%undef";
    case "ParamRef": {
      const existing = locals.get(e.name);
      if (existing) return existing;
      const dst = nextReg();
      out.push({ kind: "LoadParam", dst, name: e.name });
      return dst;
    }
    case "StateFieldRead": {
      const dst = nextReg();
      out.push({
        kind: "LoadSoA",
        dst,
        state: e.stateName,
        field: e.field,
        isNext: e.isNext,
        mirType: inferMirType(e.ty),
      });
      return dst;
    }
    case "VecComponent": {
      const vec = lowerExpr(e.vec, consts, locals, counter, out);
      const dst = nextReg();
      const lane =
        e.vec.ty.kind === "Quat"
          ? e.component === "w" ? 0 : e.component === "x" ? 1 : e.component === "y" ? 2 : 3
          : e.component === "x" ? 0 : e.component === "y" ? 1 : 2;
      out.push({ kind: "VecExtract", dst, vec, lane });
      return dst;
    }
    case "Vec3": {
      const x = lowerExpr(e.x, consts, locals, counter, out);
      const y = lowerExpr(e.y, consts, locals, counter, out);
      const z = lowerExpr(e.z, consts, locals, counter, out);
      const dst = nextReg();
      out.push({ kind: "ConstVec3", dst, x, y, z });
      return dst;
    }
    case "Quat": {
      const w = lowerExpr(e.w, consts, locals, counter, out);
      const x = lowerExpr(e.x, consts, locals, counter, out);
      const y = lowerExpr(e.y, consts, locals, counter, out);
      const z = lowerExpr(e.z, consts, locals, counter, out);
      const dst = nextReg();
      out.push({ kind: "ConstQuat", dst, w, x, y, z });
      return dst;
    }
    case "Mat3": {
      const elems = e.elems.map((el) => lowerExpr(el, consts, locals, counter, out));
      const dst = nextReg();
      out.push({ kind: "ConstMat3", dst, elems });
      return dst;
    }
    case "IfExpr": {
      const cond = lowerExpr(e.cond, consts, locals, counter, out);
      const thenVal = lowerExpr(e.thenExpr, consts, locals, counter, out);
      const elseVal = lowerExpr(e.elseExpr, consts, locals, counter, out);
      const dst = nextReg();
      out.push({ kind: "Select", dst, cond, thenVal, elseVal, mirType: inferMirType(e.ty) });
      return dst;
    }
    case "UnaryNeg": {
      const src = lowerExpr(e.operand, consts, locals, counter, out);
      const dst = nextReg();
      out.push({ kind: "UnaryNeg", dst, src, mirType: inferMirType(e.ty) });
      return dst;
    }
    case "Binary": {
      const lhs = lowerExpr(e.left, consts, locals, counter, out);
      const rhs = lowerExpr(e.right, consts, locals, counter, out);
      const dst = nextReg();
      out.push({ kind: "BinOp", dst, op: e.op, lhs, rhs, mirType: inferMirType(e.ty) });
      return dst;
    }
    case "Call": {
      const args = e.args.map((a) => lowerExpr(a, consts, locals, counter, out));
      const dst = nextReg();
      out.push({ kind: "Call", dst, intrinsic: e.callee, args, mirType: inferMirType(e.ty) });
      return dst;
    }
  }
}

function lowerStmts(
  stmts: HirStmt[],
  consts: Map<string, number>,
  locals: Map<string, string>,
  counter: { n: number },
  out: MirInst[],
  retBox: { reg?: string },
): void {
  for (const s of stmts) {
    if (s.kind === "Let") {
      locals.set(s.name, lowerExpr(s.value, consts, locals, counter, out));
    } else if (s.kind === "AssignField") {
      const src = lowerExpr(s.value, consts, locals, counter, out);
      out.push({ kind: "StoreSoA", state: s.stateName, field: s.field, src, mirType: inferMirType(s.value.ty) });
    } else if (s.kind === "If") {
      const cond = lowerExpr(s.cond, consts, locals, counter, out);
      const thenInsts: MirInst[] = [];
      lowerStmts(s.thenStmts, consts, new Map(locals), counter, thenInsts, retBox);
      let elseInsts: MirInst[] | undefined;
      if (s.elseStmts) {
        elseInsts = [];
        lowerStmts(s.elseStmts, consts, new Map(locals), counter, elseInsts, retBox);
      }
      out.push({ kind: "Branch", cond, thenInsts, elseInsts });
    } else if (s.kind === "For") {
      const loopLocals = new Map(locals);
      loopLocals.set(s.varName, `%loop_${s.varName}`);
      const body: MirInst[] = [];
      lowerStmts(s.body, consts, loopLocals, counter, body, retBox);
      out.push({ kind: "ForLoop", varName: s.varName, start: s.start, end: s.end, body });
    } else if (s.kind === "Return") {
      retBox.reg = lowerExpr(s.value, consts, locals, counter, out);
    } else if (s.kind === "Expr") {
      lowerExpr(s.expr, consts, locals, counter, out);
    }
  }
}

export function lowerToMir(hir: HirProgram, optimize = true): MirProgram {
  const layouts: SoAStateLayout[] = hir.states.map((st) => {
    let descOff = 0;
    let totalBytes = 0;
    let totalPad = 0;
    const fields: SoAFieldLayout[] = st.fields.map((f) => {
      const mirType = inferMirType(f.ty);
      const [lanes, activeLanes, alignmentBytes] =
        mirType === "vec3_simd4" ? [4, 3, 32]
        : mirType === "quat_simd4" ? [4, 4, 32]
        : mirType === "mat3_simd12" ? [12, 9, 32]
        : mirType === "mat4_simd16" ? [16, 16, 32]
        : [1, 1, 8];
      const bytesPerEntity = lanes * 8;
      const paddingBytesPerEntity = (lanes - activeLanes) * 8;
      const layout: SoAFieldLayout = {
        name: f.name,
        mirType,
        lanes,
        activeLanes,
        descriptorOffsetBytes: descOff,
        bytesPerEntity,
        alignmentBytes,
        paddingBytesPerEntity,
      };
      descOff += 8;
      totalBytes += bytesPerEntity;
      totalPad += paddingBytesPerEntity;
      return layout;
    });
    return { stateName: st.name, fields, totalBytesPerEntity: totalBytes, totalPaddingBytesPerEntity: totalPad };
  });

  const constMap = new Map<string, number>();
  for (const c of hir.consts) {
    if (c.scalarValue !== undefined) constMap.set(c.name, c.scalarValue);
  }

  const functions: MirFn[] = hir.functions.map((f: HirFn) => {
    const locals = new Map<string, string>();
    const params: Array<[string, MirType]> = [];
    for (const p of f.params) {
      locals.set(p.name, `%arg_${p.name}`);
      params.push([p.name, inferMirType(p.ty)]);
    }
    const insts: MirInst[] = [];
    const retBox: { reg?: string } = {};
    lowerStmts(f.body, constMap, locals, { n: 0 }, insts, retBox);
    return { name: f.name, params, returnType: inferMirType(f.returnType), insts, retReg: retBox.reg };
  });

  const systems: MirSystem[] = hir.systems.map((sys) => {
    const insts: MirInst[] = [];
    lowerStmts(sys.stmts, constMap, new Map(), { n: 0 }, insts, {});
    return { name: sys.name, dtParam: sys.dtParam, stateName: sys.stateName, insts };
  });

  const tests: MirTest[] = hir.tests.map((t) => {
    const insts: MirInst[] = [];
    lowerStmts(t.body, constMap, new Map(), { n: 0 }, insts, {});
    return { name: t.name, insts };
  });

  const beforeInstCount =
    systems.reduce((a, s) => a + countInsts(s.insts), 0) +
    tests.reduce((a, t) => a + countInsts(t.insts), 0);

  const optStats: MirOptStats = {
    beforeInstCount,
    afterInstCount: beforeInstCount,
    foldedConstants: 0,
    inlinedCalls: 0,
    unrolledLoops: 0,
    cseEliminated: 0,
    dceEliminated: 0,
  };

  if (optimize) {
    const fnMap = new Map(functions.map((f) => [f.name, f]));
    for (const s of systems) {
      const uid = { n: 0 };
      let res = passInlineFns(s.insts, fnMap, uid, optStats);
      res = passUnrollLoops(res, uid, optStats);
      res = passConstFold(res, optStats);
      res = passCse(res, optStats);
      s.insts = passDce(res, optStats);
    }
    for (const t of tests) {
      const uid = { n: 0 };
      let res = passInlineFns(t.insts, fnMap, uid, optStats);
      res = passUnrollLoops(res, uid, optStats);
      res = passConstFold(res, optStats);
      res = passCse(res, optStats);
      t.insts = passDce(res, optStats);
    }
  }

  optStats.afterInstCount =
    systems.reduce((a, s) => a + countInsts(s.insts), 0) +
    tests.reduce((a, t) => a + countInsts(t.insts), 0);

  return { layouts, functions, systems, tests, optStats };
}

function dumpInsts(insts: MirInst[], indent: string, out: string[]): void {
  for (const inst of insts) {
    switch (inst.kind) {
      case "ConstF64": out.push(`${indent}${inst.dst} = const.f64 ${inst.value}`); break;
      case "ConstVec3": out.push(`${indent}${inst.dst} = simd4.pack <${inst.x}, ${inst.y}, ${inst.z}, 0.0>`); break;
      case "ConstQuat": out.push(`${indent}${inst.dst} = quat.pack <${inst.w}, ${inst.x}, ${inst.y}, ${inst.z}>`); break;
      case "ConstMat3": out.push(`${indent}${inst.dst} = mat3.pack [${inst.elems.join(", ")}]`); break;
      case "LoadParam": out.push(`${indent}${inst.dst} = param.f64 %${inst.name}`); break;
      case "LoadSoA": out.push(`${indent}${inst.dst} = soa.load.${inst.mirType} @${inst.isNext ? "next" : "prev"}.${inst.state}.${inst.field}[%i]`); break;
      case "StoreSoA": out.push(`${indent}soa.store.${inst.mirType} @next.${inst.state}.${inst.field}[%i], ${inst.src}`); break;
      case "VecExtract": out.push(`${indent}${inst.dst} = simd4.extract ${inst.vec}, lane ${inst.lane}`); break;
      case "Select": out.push(`${indent}${inst.dst} = select.${inst.mirType} ${inst.cond}, ${inst.thenVal}, ${inst.elseVal}`); break;
      case "UnaryNeg": out.push(`${indent}${inst.dst} = neg.${inst.mirType} ${inst.src}`); break;
      case "BinOp": out.push(`${indent}${inst.dst} = ${inst.op}.${inst.mirType} ${inst.lhs}, ${inst.rhs}`); break;
      case "Call": out.push(`${indent}${inst.dst} = call @det_${inst.intrinsic}(${inst.args.join(", ")}) : ${inst.mirType}`); break;
      case "ForLoop":
        out.push(`${indent}for ${inst.varName} in ${inst.start}..${inst.end} {`);
        dumpInsts(inst.body, indent + "  ", out);
        out.push(`${indent}}`);
        break;
      case "Branch":
        out.push(`${indent}if ${inst.cond} {`);
        dumpInsts(inst.thenInsts, indent + "  ", out);
        if (inst.elseInsts) {
          out.push(`${indent}} else {`);
          dumpInsts(inst.elseInsts, indent + "  ", out);
        }
        out.push(`${indent}}`);
        break;
    }
  }
}

export function formatMirIr(mir: MirProgram): string {
  const lines: string[] = ["; AeroTick Ultra v2.0 Unit-Erased SoA MIR", ""];
  for (const l of mir.layouts) {
    lines.push(
      `soa_layout ${l.stateName} (${l.totalBytesPerEntity} bytes/entity, ${l.totalPaddingBytesPerEntity} padding bytes, ${cacheLines64b(l)}x64B cache lines, ${cacheLineUtilPct(l).toFixed(1)}% util) {`,
    );
    for (const f of l.fields) {
      lines.push(
        `  ${f.name.padEnd(12)} : ${f.mirType.padEnd(12)} | desc_off=${String(f.descriptorOffsetBytes).padStart(2)}B | align=${String(f.alignmentBytes).padStart(2)}B | stride=${String(f.bytesPerEntity).padStart(2)}B | pad=${f.paddingBytesPerEntity}B`,
      );
    }
    lines.push("}", "");
  }
  for (const sys of mir.systems) {
    lines.push(`kernel @${sys.name}(%prev: *const ${sys.stateName}_SoA, %next: *mut ${sys.stateName}_SoA, %count: usize, %${sys.dtParam}: f64) {`);
    lines.push("  for %i in 0..%count {");
    dumpInsts(sys.insts, "    ", lines);
    lines.push("  }", "}", "");
  }
  return lines.join("\n");
}

export function formatMirStats(mir: MirProgram): string {
  const out = [
    "AeroTick MIR Optimization & SoA Cache Report",
    `  instructions_before : ${mir.optStats.beforeInstCount}`,
    `  instructions_after  : ${mir.optStats.afterInstCount}`,
    `  constants_folded    : ${mir.optStats.foldedConstants}`,
    `  pure_fns_inlined    : ${mir.optStats.inlinedCalls}`,
    `  loops_unrolled      : ${mir.optStats.unrolledLoops}`,
    `  cse_eliminated      : ${mir.optStats.cseEliminated}`,
    `  dce_eliminated      : ${mir.optStats.dceEliminated}`,
  ];
  for (const l of mir.layouts) {
    out.push(
      `  soa[${l.stateName}] => ${l.totalBytesPerEntity} B/entity | ${l.totalPaddingBytesPerEntity} B pad | ${cacheLines64b(l)} x 64B cache lines | ${cacheLineUtilPct(l).toFixed(1)}% active lane utilization`,
    );
    if (l.totalPaddingBytesPerEntity > 0) {
      out.push(`  opt[${l.stateName}] => ${columnarSavingsSummary(l, 64)}`);
    }
  }
  return out.join("\n");
}
