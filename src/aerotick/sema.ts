import { BinOp, Expr, Item, Program, Stmt, TypeExpr, UnitExpr } from "./ast.js";
import { Diagnostic, diagError, diagWarning, Span } from "./span.js";

export interface DimVector {
  si: [number, number, number, number, number, number, number];
  rad: number;
}

export const DIM_DIMENSIONLESS: DimVector = { si: [0, 0, 0, 0, 0, 0, 0], rad: 0 };
export const DIM_METER: DimVector = { si: [1, 0, 0, 0, 0, 0, 0], rad: 0 };
export const DIM_KILOGRAM: DimVector = { si: [0, 1, 0, 0, 0, 0, 0], rad: 0 };
export const DIM_SECOND: DimVector = { si: [0, 0, 1, 0, 0, 0, 0], rad: 0 };
export const DIM_AMPERE: DimVector = { si: [0, 0, 0, 1, 0, 0, 0], rad: 0 };
export const DIM_KELVIN: DimVector = { si: [0, 0, 0, 0, 1, 0, 0], rad: 0 };
export const DIM_MOLE: DimVector = { si: [0, 0, 0, 0, 0, 1, 0], rad: 0 };
export const DIM_CANDELA: DimVector = { si: [0, 0, 0, 0, 0, 0, 1], rad: 0 };
export const DIM_RADIAN: DimVector = { si: [0, 0, 0, 0, 0, 0, 0], rad: 1 };
export const DIM_NEWTON: DimVector = { si: [1, 1, -2, 0, 0, 0, 0], rad: 0 };
export const DIM_JOULE: DimVector = { si: [2, 1, -2, 0, 0, 0, 0], rad: 0 };
export const DIM_WATT: DimVector = { si: [2, 1, -3, 0, 0, 0, 0], rad: 0 };
export const DIM_PASCAL: DimVector = { si: [-1, 1, -2, 0, 0, 0, 0], rad: 0 };
export const DIM_HERTZ: DimVector = { si: [0, 0, -1, 0, 0, 0, 0], rad: 0 };
export const DIM_ACCEL: DimVector = { si: [1, 0, -2, 0, 0, 0, 0], rad: 0 };
export const DIM_VELOCITY: DimVector = { si: [1, 0, -1, 0, 0, 0, 0], rad: 0 };
export const DIM_ANGULAR_VEL: DimVector = { si: [0, 0, -1, 0, 0, 0, 0], rad: 1 };

function clampI8(n: number): number {
  return Math.max(-128, Math.min(127, Math.trunc(n)));
}

export function dimEq(a: DimVector, b: DimVector): boolean {
  if (a.rad !== b.rad) return false;
  for (let i = 0; i < 7; i++) {
    if (a.si[i] !== b.si[i]) return false;
  }
  return true;
}

export function dimMul(a: DimVector, b: DimVector): DimVector {
  return {
    si: [
      clampI8(a.si[0] + b.si[0]),
      clampI8(a.si[1] + b.si[1]),
      clampI8(a.si[2] + b.si[2]),
      clampI8(a.si[3] + b.si[3]),
      clampI8(a.si[4] + b.si[4]),
      clampI8(a.si[5] + b.si[5]),
      clampI8(a.si[6] + b.si[6]),
    ],
    rad: clampI8(a.rad + b.rad),
  };
}

export function dimDiv(a: DimVector, b: DimVector): DimVector {
  return {
    si: [
      clampI8(a.si[0] - b.si[0]),
      clampI8(a.si[1] - b.si[1]),
      clampI8(a.si[2] - b.si[2]),
      clampI8(a.si[3] - b.si[3]),
      clampI8(a.si[4] - b.si[4]),
      clampI8(a.si[5] - b.si[5]),
      clampI8(a.si[6] - b.si[6]),
    ],
    rad: clampI8(a.rad - b.rad),
  };
}

export function dimPow(a: DimVector, exp: number): DimVector {
  return {
    si: [
      clampI8(a.si[0] * exp),
      clampI8(a.si[1] * exp),
      clampI8(a.si[2] * exp),
      clampI8(a.si[3] * exp),
      clampI8(a.si[4] * exp),
      clampI8(a.si[5] * exp),
      clampI8(a.si[6] * exp),
    ],
    rad: clampI8(a.rad * exp),
  };
}

export function dimInv(a: DimVector): DimVector {
  return {
    si: [
      clampI8(-a.si[0]),
      clampI8(-a.si[1]),
      clampI8(-a.si[2]),
      clampI8(-a.si[3]),
      clampI8(-a.si[4]),
      clampI8(-a.si[5]),
      clampI8(-a.si[6]),
    ],
    rad: clampI8(-a.rad),
  };
}

export function dimSqrt(a: DimVector): DimVector | undefined {
  if (a.rad % 2 !== 0) return undefined;
  for (let i = 0; i < 7; i++) if (a.si[i] % 2 !== 0) return undefined;
  return {
    si: [
      a.si[0] / 2,
      a.si[1] / 2,
      a.si[2] / 2,
      a.si[3] / 2,
      a.si[4] / 2,
      a.si[5] / 2,
      a.si[6] / 2,
    ],
    rad: a.rad / 2,
  };
}

export function dimCbrt(a: DimVector): DimVector | undefined {
  if (a.rad % 3 !== 0) return undefined;
  for (let i = 0; i < 7; i++) if (a.si[i] % 3 !== 0) return undefined;
  return {
    si: [
      a.si[0] / 3,
      a.si[1] / 3,
      a.si[2] / 3,
      a.si[3] / 3,
      a.si[4] / 3,
      a.si[5] / 3,
      a.si[6] / 3,
    ],
    rad: a.rad / 3,
  };
}

export function formatDim(d: DimVector): string {
  if (dimEq(d, DIM_DIMENSIONLESS)) return "1";
  if (dimEq(d, DIM_NEWTON)) return "N (kg*m/s^2)";
  if (dimEq(d, DIM_JOULE)) return "J (kg*m^2/s^2)";
  if (dimEq(d, DIM_WATT)) return "W (kg*m^2/s^3)";
  if (dimEq(d, DIM_PASCAL)) return "Pa (kg/(m*s^2))";
  const syms = ["m", "kg", "s", "A", "K", "mol", "cd"];
  const order = [1, 0, 2, 3, 4, 5, 6]; // kg, m, s, A, K, mol, cd
  const num: string[] = [];
  const den: string[] = [];
  for (const i of order) {
    const e = d.si[i];
    if (e > 0) num.push(e === 1 ? syms[i] : `${syms[i]}^${e}`);
    else if (e < 0) den.push(e === -1 ? syms[i] : `${syms[i]}^${Math.abs(e)}`);
  }
  if (d.rad > 0) num.push(d.rad === 1 ? "rad" : `rad^${d.rad}`);
  else if (d.rad < 0) den.push(d.rad === -1 ? "rad" : `rad^${Math.abs(d.rad)}`);
  const numStr = num.length === 0 ? "1" : num.join("*");
  return den.length === 0 ? numStr : `${numStr}/${den.join("*")}`;
}

export function lookupBuiltinUnit(sym: string): [DimVector, number] | undefined {
  switch (sym) {
    case "m": return [DIM_METER, 1.0];
    case "km": return [DIM_METER, 1000.0];
    case "cm": return [DIM_METER, 0.01];
    case "mm": return [DIM_METER, 0.001];
    case "ft": return [DIM_METER, 0.3048];
    case "in": return [DIM_METER, 0.0254];
    case "kg": return [DIM_KILOGRAM, 1.0];
    case "g": return [DIM_KILOGRAM, 0.001];
    case "s": return [DIM_SECOND, 1.0];
    case "ms": return [DIM_SECOND, 0.001];
    case "A": return [DIM_AMPERE, 1.0];
    case "K": return [DIM_KELVIN, 1.0];
    case "mol": return [DIM_MOLE, 1.0];
    case "cd": return [DIM_CANDELA, 1.0];
    case "rad": return [DIM_RADIAN, 1.0];
    case "deg": return [DIM_RADIAN, Math.PI / 180.0];
    case "rpm": return [DIM_ANGULAR_VEL, (2.0 * Math.PI) / 60.0];
    case "kn": return [DIM_VELOCITY, 1852.0 / 3600.0];
    case "g0": return [DIM_ACCEL, 9.80665];
    case "N": return [DIM_NEWTON, 1.0];
    case "kN": return [DIM_NEWTON, 1000.0];
    case "J": return [DIM_JOULE, 1.0];
    case "W": return [DIM_WATT, 1.0];
    case "Pa": return [DIM_PASCAL, 1.0];
    case "MPa": return [DIM_PASCAL, 1_000_000.0];
    case "bar": return [DIM_PASCAL, 100_000.0];
    case "atm": return [DIM_PASCAL, 101_325.0];
    case "Hz": return [DIM_HERTZ, 1.0];
    default: return undefined;
  }
}

export type ValueType =
  | { kind: "Scalar"; dim: DimVector }
  | { kind: "Vec3"; dim: DimVector }
  | { kind: "Quat" }
  | { kind: "Mat3"; dim: DimVector }
  | { kind: "Mat4" }
  | { kind: "Bool" }
  | { kind: "StateRef"; stateName: string; isNext: boolean };

export function typesEqual(a: ValueType, b: ValueType): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "Scalar" || a.kind === "Vec3" || a.kind === "Mat3") {
    return dimEq(a.dim, (b as typeof a).dim);
  }
  if (a.kind === "StateRef" && b.kind === "StateRef") {
    return a.stateName === b.stateName && a.isNext === b.isNext;
  }
  return true;
}

export function formatType(t: ValueType): string {
  switch (t.kind) {
    case "Scalar": return `Scalar<${formatDim(t.dim)}>`;
    case "Vec3": return `Vec3<${formatDim(t.dim)}>`;
    case "Quat": return "Quat";
    case "Mat3": return `Mat3<${formatDim(t.dim)}>`;
    case "Mat4": return "Mat4";
    case "Bool": return "Bool";
    case "StateRef": return t.isNext ? `next:${t.stateName}` : `prev:${t.stateName}`;
  }
}

export interface HirConst {
  name: string;
  ty: ValueType;
  scalarValue?: number;
  span: Span;
}

export interface HirStateField {
  name: string;
  ty: ValueType;
  span: Span;
}

export interface HirState {
  name: string;
  fields: HirStateField[];
  span: Span;
}

export interface HirParam {
  name: string;
  ty: ValueType;
  span: Span;
}

export interface HirFn {
  name: string;
  params: HirParam[];
  returnType: ValueType;
  body: HirStmt[];
  span: Span;
}

export interface HirSystem {
  name: string;
  dtParam: string;
  prevName: string;
  nextName: string;
  stateName: string;
  stmts: HirStmt[];
  span: Span;
}

export interface HirTest {
  name: string;
  body: HirStmt[];
  span: Span;
}

export interface TypedBinding {
  name: string;
  ty: ValueType;
  span: Span;
}

export type HirStmt =
  | { kind: "Let"; name: string; ty: ValueType; value: HirExpr; span: Span }
  | { kind: "AssignField"; stateName: string; field: string; value: HirExpr; span: Span }
  | { kind: "If"; cond: HirExpr; thenStmts: HirStmt[]; elseStmts?: HirStmt[]; span: Span }
  | { kind: "For"; varName: string; start: number; end: number; body: HirStmt[]; span: Span }
  | { kind: "Return"; value: HirExpr; span: Span }
  | { kind: "Expr"; expr: HirExpr; span: Span };

export type HirExpr =
  | { kind: "Number"; value: number; ty: ValueType; span: Span }
  | { kind: "ConstRef"; name: string; ty: ValueType; span: Span }
  | { kind: "LocalRef"; name: string; ty: ValueType; span: Span }
  | { kind: "ParamRef"; name: string; ty: ValueType; span: Span }
  | { kind: "StateFieldRead"; isNext: boolean; stateName: string; field: string; ty: ValueType; span: Span }
  | { kind: "VecComponent"; vec: HirExpr; component: "w" | "x" | "y" | "z"; ty: ValueType; span: Span }
  | { kind: "Vec3"; x: HirExpr; y: HirExpr; z: HirExpr; ty: ValueType; span: Span }
  | { kind: "Quat"; w: HirExpr; x: HirExpr; y: HirExpr; z: HirExpr; ty: ValueType; span: Span }
  | { kind: "Mat3"; elems: HirExpr[]; ty: ValueType; span: Span }
  | { kind: "IfExpr"; cond: HirExpr; thenExpr: HirExpr; elseExpr: HirExpr; ty: ValueType; span: Span }
  | { kind: "UnaryNeg"; operand: HirExpr; ty: ValueType; span: Span }
  | { kind: "Binary"; op: BinOp; left: HirExpr; right: HirExpr; ty: ValueType; span: Span }
  | { kind: "Call"; callee: string; args: HirExpr[]; ty: ValueType; span: Span };

export interface HirProgram {
  unitAliases: Array<{ name: string; dim: DimVector; scale: number; span: Span }>;
  consts: HirConst[];
  states: HirState[];
  functions: HirFn[];
  systems: HirSystem[];
  tests: HirTest[];
  topBindings: TypedBinding[];
}

interface FnSig {
  params: ValueType[];
  ret: ValueType;
}

interface Scope {
  unitAliases: Map<string, [DimVector, number]>;
  consts: Map<string, HirConst>;
  states: Map<string, HirState>;
  fnSigs: Map<string, FnSig>;
  locals: Map<string, ValueType>;
  params: Map<string, ValueType>;
  inStep: boolean;
  inFn: boolean;
  inTest: boolean;
  currentFn?: string;
  expectedReturn?: ValueType;
  sawReturn: boolean;
  systemName?: string;
  prevName?: string;
  nextName?: string;
  stateName?: string;
  assignedNextFields: Set<string>;
}

const FORBIDDEN_ALLOC = new Set(["alloc", "malloc", "calloc", "realloc", "Box", "Vec", "new", "spawn"]);

function mismatchCode(expected: ValueType, found: ValueType): string {
  if (
    (expected.kind === "Scalar" && found.kind === "Scalar") ||
    (expected.kind === "Vec3" && found.kind === "Vec3") ||
    (expected.kind === "Mat3" && found.kind === "Mat3")
  ) {
    return "E0202";
  }
  return "E0203";
}

function resolveUnit(
  unit: UnitExpr,
  aliases: Map<string, [DimVector, number]>,
  diagnostics: Diagnostic[],
): [DimVector, number] | undefined {
  switch (unit.kind) {
    case "One":
      return [DIM_DIMENSIONLESS, 1.0];
    case "Symbol": {
      const alias = aliases.get(unit.name);
      if (alias) return alias;
      const builtin = lookupBuiltinUnit(unit.name);
      if (builtin) return builtin;
      diagnostics.push(
        diagError("E0201", `Unknown physical unit '${unit.name}'`, unit.span, "unrecognized SI unit"),
      );
      return undefined;
    }
    case "Mul": {
      const l = resolveUnit(unit.left, aliases, diagnostics);
      const r = resolveUnit(unit.right, aliases, diagnostics);
      if (!l || !r) return undefined;
      return [dimMul(l[0], r[0]), l[1] * r[1]];
    }
    case "Div": {
      const l = resolveUnit(unit.left, aliases, diagnostics);
      const r = resolveUnit(unit.right, aliases, diagnostics);
      if (!l || !r) return undefined;
      return [dimDiv(l[0], r[0]), l[1] / r[1]];
    }
    case "Pow": {
      const b = resolveUnit(unit.base, aliases, diagnostics);
      if (!b) return undefined;
      return [dimPow(b[0], unit.exp), Math.pow(b[1], unit.exp)];
    }
  }
}

function resolveType(
  te: TypeExpr,
  aliases: Map<string, [DimVector, number]>,
  diagnostics: Diagnostic[],
): ValueType | undefined {
  switch (te.kind) {
    case "ScalarUnit": {
      const u = resolveUnit(te.unit, aliases, diagnostics);
      return u ? { kind: "Scalar", dim: u[0] } : undefined;
    }
    case "Vec3": {
      const u = resolveUnit(te.unit, aliases, diagnostics);
      return u ? { kind: "Vec3", dim: u[0] } : undefined;
    }
    case "Quat":
      return { kind: "Quat" };
    case "Mat3": {
      const u = resolveUnit(te.unit, aliases, diagnostics);
      return u ? { kind: "Mat3", dim: u[0] } : undefined;
    }
    case "Mat4":
      return { kind: "Mat4" };
  }
}

function evalConstScalar(expr: HirExpr, consts: Map<string, HirConst>): number | undefined {
  if (expr.kind === "Number") return expr.value;
  if (expr.kind === "ConstRef") return consts.get(expr.name)?.scalarValue;
  if (expr.kind === "UnaryNeg") {
    const v = evalConstScalar(expr.operand, consts);
    return v === undefined ? undefined : -v;
  }
  if (expr.kind === "Binary") {
    const l = evalConstScalar(expr.left, consts);
    const r = evalConstScalar(expr.right, consts);
    if (l === undefined || r === undefined) return undefined;
    switch (expr.op) {
      case "Add": return l + r;
      case "Sub": return l - r;
      case "Mul": return l * r;
      case "Div": return r === 0 ? 0 : l / r;
      case "Pow": return Math.pow(l, r);
      case "Eq": return l === r ? 1 : 0;
      case "Ne": return l !== r ? 1 : 0;
      case "Lt": return l < r ? 1 : 0;
      case "Le": return l <= r ? 1 : 0;
      case "Gt": return l > r ? 1 : 0;
      case "Ge": return l >= r ? 1 : 0;
    }
  }
  return undefined;
}

function evalStaticInt(expr: HirExpr, consts: Map<string, HirConst>): number | undefined {
  if (expr.ty.kind !== "Scalar" || !dimEq(expr.ty.dim, DIM_DIMENSIONLESS)) return undefined;
  const v = evalConstScalar(expr, consts);
  if (v !== undefined && Number.isFinite(v) && Number.isInteger(v) && v >= -1_000_000 && v <= 1_000_000) {
    return v;
  }
  return undefined;
}

function isZeroLit(e: Expr): boolean {
  return e.kind === "Quantity" && !e.unit && e.value === 0;
}

function checkExpr(expr: Expr, scope: Scope, diagnostics: Diagnostic[]): HirExpr | undefined {
  switch (expr.kind) {
    case "Quantity": {
      if (expr.unit) {
        const u = resolveUnit(expr.unit, scope.unitAliases, diagnostics);
        if (!u) return undefined;
        return { kind: "Number", value: expr.value * u[1], ty: { kind: "Scalar", dim: u[0] }, span: expr.span };
      }
      return {
        kind: "Number",
        value: expr.value,
        ty: { kind: "Scalar", dim: DIM_DIMENSIONLESS },
        span: expr.span,
      };
    }
    case "Ident": {
      const loc = scope.locals.get(expr.name);
      if (loc) return { kind: "LocalRef", name: expr.name, ty: loc, span: expr.span };
      const par = scope.params.get(expr.name);
      if (par) return { kind: "ParamRef", name: expr.name, ty: par, span: expr.span };
      const cst = scope.consts.get(expr.name);
      if (cst) return { kind: "ConstRef", name: expr.name, ty: cst.ty, span: expr.span };
      diagnostics.push(
        diagError("E0201", `Undefined symbol '${expr.name}'`, expr.span, "not found in scope"),
      );
      return undefined;
    }
    case "MemberAccess": {
      const obj = checkExpr(expr.object, scope, diagnostics);
      if (!obj) return undefined;
      if (obj.ty.kind === "StateRef") {
        const st = scope.states.get(obj.ty.stateName);
        if (!st) return undefined;
        const sf = st.fields.find((f) => f.name === expr.field);
        if (!sf) {
          diagnostics.push(
            diagError(
              "E0201",
              `Unknown field '${expr.field}' on state '${obj.ty.stateName}'`,
              expr.fieldSpan,
              "unknown field",
            ),
          );
          return undefined;
        }
        if (obj.ty.isNext && !scope.assignedNextFields.has(expr.field)) {
          diagnostics.push(
            diagError(
              "E0302",
              `Read from uninitialized next state field '${expr.field}'`,
              expr.span,
              "read before assignment in `next`",
            ),
          );
        }
        return {
          kind: "StateFieldRead",
          isNext: obj.ty.isNext,
          stateName: obj.ty.stateName,
          field: expr.field,
          ty: sf.ty,
          span: expr.span,
        };
      }
      if (obj.ty.kind === "Vec3") {
        if (expr.field !== "x" && expr.field !== "y" && expr.field !== "z") {
          diagnostics.push(
            diagError("E0201", `Unknown vector component '.${expr.field}'`, expr.fieldSpan, "expected x, y, or z"),
          );
          return undefined;
        }
        return {
          kind: "VecComponent",
          vec: obj,
          component: expr.field,
          ty: { kind: "Scalar", dim: obj.ty.dim },
          span: expr.span,
        };
      }
      if (obj.ty.kind === "Quat") {
        if (expr.field !== "w" && expr.field !== "x" && expr.field !== "y" && expr.field !== "z") {
          diagnostics.push(
            diagError(
              "E0201",
              `Unknown quaternion component '.${expr.field}'`,
              expr.fieldSpan,
              "expected w, x, y, or z",
            ),
          );
          return undefined;
        }
        return {
          kind: "VecComponent",
          vec: obj,
          component: expr.field,
          ty: { kind: "Scalar", dim: DIM_DIMENSIONLESS },
          span: expr.span,
        };
      }
      diagnostics.push(
        diagError("E0203", `Cannot access '.${expr.field}' on ${formatType(obj.ty)}`, expr.fieldSpan, "invalid member access"),
      );
      return undefined;
    }
    case "Vec3Lit": {
      const hx = checkExpr(expr.x, scope, diagnostics);
      const hy = checkExpr(expr.y, scope, diagnostics);
      const hz = checkExpr(expr.z, scope, diagnostics);
      if (!hx || !hy || !hz) return undefined;
      if (hx.ty.kind !== "Scalar" || hy.ty.kind !== "Scalar" || hz.ty.kind !== "Scalar") {
        diagnostics.push(
          diagError("E0203", "Vec3 components must be scalar quantities", expr.span, "non-scalar Vec3 component"),
        );
        return undefined;
      }
      let targetDim = hx.ty.dim;
      if (isZeroLit(expr.x) && !dimEq(hy.ty.dim, DIM_DIMENSIONLESS)) targetDim = hy.ty.dim;
      else if (isZeroLit(expr.x) && !dimEq(hz.ty.dim, DIM_DIMENSIONLESS)) targetDim = hz.ty.dim;
      const checks: Array<[DimVector, Expr]> = [
        [hx.ty.dim, expr.x],
        [hy.ty.dim, expr.y],
        [hz.ty.dim, expr.z],
      ];
      for (const [d, raw] of checks) {
        if (!dimEq(d, targetDim) && !isZeroLit(raw)) {
          diagnostics.push(
            diagError(
              "E0202",
              `Inconsistent physical units across Vec3 components: expected ${formatDim(targetDim)}, found ${formatDim(d)}`,
              raw.span,
              `has unit ${formatDim(d)}`,
            ),
          );
          return undefined;
        }
      }
      return { kind: "Vec3", x: hx, y: hy, z: hz, ty: { kind: "Vec3", dim: targetDim }, span: expr.span };
    }
    case "QuatLit": {
      const hw = checkExpr(expr.w, scope, diagnostics);
      const hx = checkExpr(expr.x, scope, diagnostics);
      const hy = checkExpr(expr.y, scope, diagnostics);
      const hz = checkExpr(expr.z, scope, diagnostics);
      if (!hw || !hx || !hy || !hz) return undefined;
      for (const [c, raw] of [
        [hw, expr.w],
        [hx, expr.x],
        [hy, expr.y],
        [hz, expr.z],
      ] as Array<[HirExpr, Expr]>) {
        if (c.ty.kind !== "Scalar" || !dimEq(c.ty.dim, DIM_DIMENSIONLESS)) {
          diagnostics.push(
            diagError(
              c.ty.kind === "Scalar" ? "E0202" : "E0203",
              `Quat components must be dimensionless, found ${formatType(c.ty)}`,
              raw.span,
              "expected dimensionless scalar",
            ),
          );
          return undefined;
        }
      }
      return { kind: "Quat", w: hw, x: hx, y: hy, z: hz, ty: { kind: "Quat" }, span: expr.span };
    }
    case "Mat3Lit": {
      const hirElems: HirExpr[] = [];
      let targetDim: DimVector | undefined;
      for (const el of expr.elems) {
        const he = checkExpr(el, scope, diagnostics);
        if (!he) return undefined;
        if (he.ty.kind !== "Scalar") {
          diagnostics.push(diagError("E0203", "Mat3 elements must be scalar quantities", el.span, "expected scalar"));
          return undefined;
        }
        if (!isZeroLit(el)) {
          if (targetDim && !dimEq(targetDim, he.ty.dim)) {
            diagnostics.push(
              diagError(
                "E0202",
                `Inconsistent physical units across Mat3 elements: expected ${formatDim(targetDim)}, found ${formatDim(he.ty.dim)}`,
                el.span,
                `has unit ${formatDim(he.ty.dim)}`,
              ),
            );
            return undefined;
          }
          targetDim = he.ty.dim;
        }
        hirElems.push(he);
      }
      return {
        kind: "Mat3",
        elems: hirElems,
        ty: { kind: "Mat3", dim: targetDim ?? DIM_DIMENSIONLESS },
        span: expr.span,
      };
    }
    case "IfExpr": {
      const hc = checkExpr(expr.cond, scope, diagnostics);
      const ht = checkExpr(expr.thenExpr, scope, diagnostics);
      const he = checkExpr(expr.elseExpr, scope, diagnostics);
      if (!hc || !ht || !he) return undefined;
      if (hc.ty.kind !== "Bool") {
        diagnostics.push(
          diagError(
            "E0203",
            "Conditional expression condition must be a boolean comparison",
            expr.cond.span,
            `found ${formatType(hc.ty)}`,
          ),
        );
      }
      if (!typesEqual(ht.ty, he.ty)) {
        diagnostics.push(
          diagError(
            mismatchCode(ht.ty, he.ty),
            `Incompatible branch types in \`if/else\` expression: ${formatType(ht.ty)} vs ${formatType(he.ty)}`,
            expr.span,
            "branch types must match",
            undefined,
            [
              { span: expr.thenExpr.span, message: `then branch has ${formatType(ht.ty)}`, isPrimary: false },
              { span: expr.elseExpr.span, message: `else branch has ${formatType(he.ty)}`, isPrimary: false },
            ],
          ),
        );
        return undefined;
      }
      return { kind: "IfExpr", cond: hc, thenExpr: ht, elseExpr: he, ty: ht.ty, span: expr.span };
    }
    case "Call": {
      if ((scope.inStep || scope.inFn) && FORBIDDEN_ALLOC.has(expr.callee)) {
        diagnostics.push(
          diagError(
            "E0303",
            `Heap allocation '${expr.callee}(...)' is forbidden inside deterministic kernel`,
            expr.calleeSpan,
            "heap allocation prohibited in hot loop",
          ),
        );
        return undefined;
      }
      if (
        (scope.inStep && scope.systemName === expr.callee) ||
        (scope.inFn && scope.currentFn === expr.callee)
      ) {
        diagnostics.push(
          diagError("E0304", `Recursion into '${expr.callee}' is forbidden`, expr.calleeSpan, "recursion prohibited"),
        );
        return undefined;
      }
      const hArgs: HirExpr[] = [];
      for (const a of expr.args) {
        const ha = checkExpr(a, scope, diagnostics);
        if (!ha) return undefined;
        hArgs.push(ha);
      }
      const sig = scope.fnSigs.get(expr.callee);
      if (sig) {
        if (sig.params.length !== hArgs.length) {
          diagnostics.push(
            diagError(
              "E0203",
              `Function '${expr.callee}' expects ${sig.params.length} argument(s), found ${hArgs.length}`,
              expr.calleeSpan,
              "argument count mismatch",
            ),
          );
          return undefined;
        }
        for (let i = 0; i < sig.params.length; i++) {
          if (!typesEqual(sig.params[i], hArgs[i].ty)) {
            diagnostics.push(
              diagError(
                mismatchCode(sig.params[i], hArgs[i].ty),
                `Argument ${i + 1} to '${expr.callee}' mismatch: expected ${formatType(sig.params[i])}, found ${formatType(hArgs[i].ty)}`,
                expr.args[i].span,
                `deduced ${formatType(hArgs[i].ty)}`,
              ),
            );
            return undefined;
          }
        }
        return { kind: "Call", callee: expr.callee, args: hArgs, ty: sig.ret, span: expr.span };
      }

      const retTy = checkBuiltinCall(expr.callee, expr.calleeSpan, expr.span, hArgs, scope, diagnostics);
      if (!retTy) return undefined;
      return { kind: "Call", callee: expr.callee, args: hArgs, ty: retTy, span: expr.span };
    }
    case "Neg": {
      const hi = checkExpr(expr.operand, scope, diagnostics);
      if (!hi) return undefined;
      return { kind: "UnaryNeg", operand: hi, ty: hi.ty, span: expr.span };
    }
    case "Binary": {
      const hl = checkExpr(expr.left, scope, diagnostics);
      const hr = checkExpr(expr.right, scope, diagnostics);
      if (!hl || !hr) return undefined;
      const lt = hl.ty;
      const rt = hr.ty;
      let ty: ValueType | undefined;

      if (expr.op === "Add" || expr.op === "Sub") {
        if (typesEqual(lt, rt) && (lt.kind === "Scalar" || lt.kind === "Vec3" || lt.kind === "Mat3")) {
          ty = lt;
        } else {
          diagnostics.push(
            diagError(
              mismatchCode(lt, rt),
              `Physical unit mismatch: cannot apply \`${expr.op}\` to \`${formatType(lt)}\` and \`${formatType(rt)}\``,
              expr.span,
              `incompatible dimensions: ${formatType(lt)} vs ${formatType(rt)}`,
              undefined,
              [
                { span: expr.left.span, message: `has type ${formatType(lt)}`, isPrimary: false },
                { span: expr.right.span, message: `has type ${formatType(rt)}`, isPrimary: false },
              ],
            ),
          );
          return undefined;
        }
      } else if (expr.op === "Mul") {
        if (lt.kind === "Scalar" && rt.kind === "Scalar") ty = { kind: "Scalar", dim: dimMul(lt.dim, rt.dim) };
        else if (lt.kind === "Vec3" && rt.kind === "Scalar") ty = { kind: "Vec3", dim: dimMul(lt.dim, rt.dim) };
        else if (lt.kind === "Scalar" && rt.kind === "Vec3") ty = { kind: "Vec3", dim: dimMul(lt.dim, rt.dim) };
        else if (lt.kind === "Quat" && rt.kind === "Quat") ty = { kind: "Quat" };
        else if (lt.kind === "Mat3" && rt.kind === "Vec3") ty = { kind: "Vec3", dim: dimMul(lt.dim, rt.dim) };
        else if (lt.kind === "Mat3" && rt.kind === "Mat3") ty = { kind: "Mat3", dim: dimMul(lt.dim, rt.dim) };
        else if (lt.kind === "Mat3" && rt.kind === "Scalar") ty = { kind: "Mat3", dim: dimMul(lt.dim, rt.dim) };
        else if (lt.kind === "Scalar" && rt.kind === "Mat3") ty = { kind: "Mat3", dim: dimMul(lt.dim, rt.dim) };
        else {
          diagnostics.push(
            diagError(
              "E0203",
              `Unsupported \`*\` between ${formatType(lt)} and ${formatType(rt)}`,
              expr.span,
              "use dot() or cross() for Vec3 * Vec3",
            ),
          );
          return undefined;
        }
      } else if (expr.op === "Div") {
        if (expr.right.kind === "Quantity" && expr.right.value === 0) {
          diagnostics.push(
            diagError(
              "E0202",
              "Division by zero physical quantity",
              expr.right.span,
              "divisor is zero",
              "Ensure divisors in deterministic physics kernels are non-zero.",
            ),
          );
          return undefined;
        }
        if (lt.kind === "Scalar" && rt.kind === "Scalar") ty = { kind: "Scalar", dim: dimDiv(lt.dim, rt.dim) };
        else if (lt.kind === "Vec3" && rt.kind === "Scalar") ty = { kind: "Vec3", dim: dimDiv(lt.dim, rt.dim) };
        else if (lt.kind === "Mat3" && rt.kind === "Scalar") ty = { kind: "Mat3", dim: dimDiv(lt.dim, rt.dim) };
        else {
          diagnostics.push(
            diagError("E0203", `Unsupported \`/\` between ${formatType(lt)} and ${formatType(rt)}`, expr.span, "invalid division"),
          );
          return undefined;
        }
      } else if (expr.op === "Pow") {
        if (
          lt.kind === "Scalar" &&
          expr.right.kind === "Quantity" &&
          !expr.right.unit &&
          Number.isInteger(expr.right.value) &&
          expr.right.value >= -127 &&
          expr.right.value <= 127
        ) {
          ty = { kind: "Scalar", dim: dimPow(lt.dim, expr.right.value) };
        } else {
          diagnostics.push(
            diagError("E0203", "Power operator requires scalar base and integer exponent", expr.span, "invalid exponent"),
          );
          return undefined;
        }
      } else {
        if (!typesEqual(lt, rt)) {
          diagnostics.push(
            diagError(
              mismatchCode(lt, rt),
              `Cannot compare incompatible types ${formatType(lt)} and ${formatType(rt)}`,
              expr.span,
              "incompatible comparison",
            ),
          );
          return undefined;
        }
        ty = { kind: "Bool" };
      }

      return { kind: "Binary", op: expr.op, left: hl, right: hr, ty, span: expr.span };
    }
  }
}

function checkBuiltinCall(
  callee: string,
  calleeSpan: Span,
  span: Span,
  args: HirExpr[],
  scope: Scope,
  diagnostics: Diagnostic[],
): ValueType | undefined {
  switch (callee) {
    case "dot":
      if (args.length === 2 && args[0].ty.kind === "Vec3" && args[1].ty.kind === "Vec3") {
        return { kind: "Scalar", dim: dimMul(args[0].ty.dim, args[1].ty.dim) };
      }
      diagnostics.push(diagError("E0203", "`dot` requires two Vec3 arguments", span, "invalid args"));
      return undefined;
    case "cross":
      if (args.length === 2 && args[0].ty.kind === "Vec3" && args[1].ty.kind === "Vec3") {
        return { kind: "Vec3", dim: dimMul(args[0].ty.dim, args[1].ty.dim) };
      }
      diagnostics.push(diagError("E0203", "`cross` requires two Vec3 arguments", span, "invalid args"));
      return undefined;
    case "norm":
      if (args.length === 1 && args[0].ty.kind === "Vec3") return { kind: "Scalar", dim: args[0].ty.dim };
      if (args.length === 1 && args[0].ty.kind === "Quat") return { kind: "Scalar", dim: DIM_DIMENSIONLESS };
      diagnostics.push(diagError("E0203", "`norm` requires one Vec3 or Quat argument", span, "invalid args"));
      return undefined;
    case "normalize":
      if (args.length === 1 && args[0].ty.kind === "Vec3") return { kind: "Vec3", dim: DIM_DIMENSIONLESS };
      if (args.length === 1 && args[0].ty.kind === "Quat") return { kind: "Quat" };
      diagnostics.push(diagError("E0203", "`normalize` requires one Vec3 or Quat argument", span, "invalid args"));
      return undefined;
    case "quat_conj":
    case "quat_norm":
      if (args.length === 1 && args[0].ty.kind === "Quat") return { kind: "Quat" };
      diagnostics.push(diagError("E0203", `\`${callee}\` requires a Quat argument`, span, "invalid args"));
      return undefined;
    case "quat_rotate":
      if (args.length === 2 && args[0].ty.kind === "Quat" && args[1].ty.kind === "Vec3") return args[1].ty;
      diagnostics.push(diagError("E0203", "`quat_rotate` requires (Quat, Vec3<U>)", span, "invalid args"));
      return undefined;
    case "quat_integrate":
      if (args.length === 3 && args[0].ty.kind === "Quat" && args[1].ty.kind === "Vec3" && args[2].ty.kind === "Scalar") {
        if (dimEq(args[1].ty.dim, DIM_ANGULAR_VEL) && dimEq(args[2].ty.dim, DIM_SECOND)) return { kind: "Quat" };
        diagnostics.push(
          diagError("E0202", "`quat_integrate` requires omega: Vec3<rad/s> and dt: s", span, "unit mismatch in quat_integrate"),
        );
        return undefined;
      }
      diagnostics.push(diagError("E0203", "`quat_integrate` requires (Quat, Vec3<rad/s>, s)", span, "type mismatch"));
      return undefined;
    case "mat3_diag":
      if (args.length === 3 && args[0].ty.kind === "Scalar" && args[1].ty.kind === "Scalar" && args[2].ty.kind === "Scalar") {
        if (dimEq(args[0].ty.dim, args[1].ty.dim) && dimEq(args[1].ty.dim, args[2].ty.dim)) {
          return { kind: "Mat3", dim: args[0].ty.dim };
        }
        diagnostics.push(
          diagError("E0202", "`mat3_diag` requires three Scalar<U> arguments with identical units", span, "incompatible diagonal units"),
        );
        return undefined;
      }
      diagnostics.push(diagError("E0203", "`mat3_diag` requires three Scalar<U> arguments", span, "invalid args"));
      return undefined;
    case "mat3_from_quat":
      if (args.length === 1 && args[0].ty.kind === "Quat") return { kind: "Mat3", dim: DIM_DIMENSIONLESS };
      diagnostics.push(diagError("E0203", "`mat3_from_quat` requires a Quat argument", span, "invalid args"));
      return undefined;
    case "mat3_transpose":
      if (args.length === 1 && args[0].ty.kind === "Mat3") return args[0].ty;
      diagnostics.push(diagError("E0203", "`mat3_transpose` requires a Mat3<U> argument", span, "invalid args"));
      return undefined;
    case "mat3_inv":
      if (args.length === 1 && args[0].ty.kind === "Mat3") return { kind: "Mat3", dim: dimInv(args[0].ty.dim) };
      diagnostics.push(diagError("E0203", "`mat3_inv` requires a Mat3<U> argument", span, "invalid args"));
      return undefined;
    case "sqrt":
      if (args.length === 1 && args[0].ty.kind === "Scalar") {
        const res = dimSqrt(args[0].ty.dim);
        if (res) return { kind: "Scalar", dim: res };
        diagnostics.push(
          diagError(
            "E0210",
            `Non-integer resulting dimension: cannot take sqrt of odd unit ${formatDim(args[0].ty.dim)}`,
            span,
            "non-integer resulting dimension",
          ),
        );
        return undefined;
      }
      diagnostics.push(diagError("E0203", "`sqrt` requires one Scalar argument", span, "invalid args"));
      return undefined;
    case "cbrt":
      if (args.length === 1 && args[0].ty.kind === "Scalar") {
        const res = dimCbrt(args[0].ty.dim);
        if (res) return { kind: "Scalar", dim: res };
        diagnostics.push(
          diagError(
            "E0210",
            `Non-integer resulting dimension: cannot take cbrt of unit ${formatDim(args[0].ty.dim)}`,
            span,
            "non-integer resulting dimension",
          ),
        );
        return undefined;
      }
      diagnostics.push(diagError("E0203", "`cbrt` requires one Scalar argument", span, "invalid args"));
      return undefined;
    case "sin":
    case "cos":
    case "tan":
      if (args.length === 1 && args[0].ty.kind === "Scalar") {
        const d = args[0].ty.dim;
        const siZero = d.si.every((v) => v === 0);
        if (siZero && (d.rad === 0 || d.rad === 1)) return { kind: "Scalar", dim: DIM_DIMENSIONLESS };
        diagnostics.push(diagError("E0202", `\`${callee}\` requires rad or dimensionless angle`, span, "invalid unit for trig"));
        return undefined;
      }
      diagnostics.push(diagError("E0203", `\`${callee}\` requires a scalar angle argument`, span, "invalid args"));
      return undefined;
    case "atan2":
      if (args.length === 2 && args[0].ty.kind === "Scalar" && args[1].ty.kind === "Scalar") {
        if (dimEq(args[0].ty.dim, args[1].ty.dim)) return { kind: "Scalar", dim: DIM_RADIAN };
        diagnostics.push(diagError("E0202", "`atan2(y, x)` requires identical dimensions", span, "unit mismatch"));
        return undefined;
      }
      diagnostics.push(diagError("E0203", "`atan2(y, x)` requires two Scalar arguments", span, "invalid args"));
      return undefined;
    case "abs":
      if (args.length === 1) return args[0].ty;
      break;
    case "min":
    case "max":
      if (args.length === 2 && typesEqual(args[0].ty, args[1].ty)) return args[0].ty;
      break;
    case "clamp":
      if (args.length === 3 && typesEqual(args[0].ty, args[1].ty) && typesEqual(args[0].ty, args[2].ty)) {
        return args[0].ty;
      }
      break;
    case "select":
      if (args.length === 3 && args[0].ty.kind === "Bool" && typesEqual(args[1].ty, args[2].ty)) return args[1].ty;
      break;
    case "assert_approx":
      if (args.length === 3) {
        if (!scope.inTest) {
          diagnostics.push(
            diagError("E0203", "`assert_approx` can only be used inside `test` blocks", calleeSpan, "only valid inside test blocks"),
          );
          return undefined;
        }
        if (!typesEqual(args[0].ty, args[1].ty) || !typesEqual(args[0].ty, args[2].ty)) {
          diagnostics.push(
            diagError(
              mismatchCode(args[0].ty, args[1].ty),
              `Unit mismatch in \`assert_approx\`: ${formatType(args[0].ty)}, ${formatType(args[1].ty)}, ${formatType(args[2].ty)}`,
              span,
              "all assert_approx arguments must have identical dimensions",
            ),
          );
          return undefined;
        }
        return { kind: "Scalar", dim: DIM_DIMENSIONLESS };
      }
      break;
  }

  diagnostics.push(diagError("E0203", `Invalid call to '${callee}'`, calleeSpan, "unknown or ill-typed intrinsic"));
  return undefined;
}

function checkStmt(stmt: Stmt, scope: Scope, diagnostics: Diagnostic[]): HirStmt | undefined {
  switch (stmt.kind) {
    case "ForbiddenLoop":
      diagnostics.push(
        diagError(
          "E0305",
          `Unbounded '${stmt.keyword}' loop forbidden inside deterministic kernel`,
          stmt.span,
          "unbounded loop violates real-time determinism",
        ),
      );
      return undefined;
    case "Let": {
      const val = checkExpr(stmt.value, scope, diagnostics);
      if (!val) return undefined;
      let ty = val.ty;
      if (stmt.typeAnn) {
        const expected = resolveType(stmt.typeAnn, scope.unitAliases, diagnostics);
        if (!expected) return undefined;
        if (!typesEqual(expected, val.ty)) {
          diagnostics.push(
            diagError(
              mismatchCode(expected, val.ty),
              `Type mismatch in 'let ${stmt.name}'`,
              stmt.value.span,
              `deduced ${formatType(val.ty)}`,
              undefined,
              [{ span: stmt.typeAnn.span, message: `expected ${formatType(expected)}`, isPrimary: false }],
            ),
          );
        }
        ty = expected;
      }
      scope.locals.set(stmt.name, ty);
      return { kind: "Let", name: stmt.name, ty, value: val, span: stmt.span };
    }
    case "Assign": {
      if (stmt.target.kind === "MemberAccess" && stmt.target.object.kind === "Ident") {
        const root = stmt.target.object.name;
        const field = stmt.target.field;
        if (scope.prevName === root) {
          diagnostics.push(
            diagError(
              "E0301",
              `Cannot mutate immutable prev state '${root}.${field}'`,
              stmt.target.span,
              "cannot assign to `prev`",
              `Write result to \`${scope.nextName ?? "next"}.${field}\` instead.`,
            ),
          );
          checkExpr(stmt.value, scope, diagnostics);
          return undefined;
        }
        if (scope.nextName === root && scope.stateName) {
          const st = scope.states.get(scope.stateName);
          if (!st) return undefined;
          const sf = st.fields.find((f) => f.name === field);
          if (!sf) {
            diagnostics.push(
              diagError("E0201", `Unknown field '${field}' on state '${scope.stateName}'`, stmt.target.fieldSpan, "unknown state field"),
            );
            return undefined;
          }
          const val = checkExpr(stmt.value, scope, diagnostics);
          if (!val) return undefined;
          if (!typesEqual(sf.ty, val.ty)) {
            diagnostics.push(
              diagError(
                mismatchCode(sf.ty, val.ty),
                `Unit mismatch assigning to '${root}.${field}'`,
                stmt.value.span,
                `deduced ${formatType(val.ty)}`,
                undefined,
                [{ span: sf.span, message: `declared as ${formatType(sf.ty)}`, isPrimary: false }],
              ),
            );
          }
          scope.assignedNextFields.add(field);
          return { kind: "AssignField", stateName: scope.stateName, field, value: val, span: stmt.span };
        }
      }
      diagnostics.push(
        diagError("E0301", "Invalid assignment target inside step", stmt.target.span, "expected `next.<field>`"),
      );
      return undefined;
    }
    case "If": {
      const condH = checkExpr(stmt.cond, scope, diagnostics);
      if (!condH) return undefined;
      if (condH.ty.kind !== "Bool") {
        diagnostics.push(
          diagError("E0203", "If condition must be a boolean comparison", stmt.cond.span, `found ${formatType(condH.ty)}`),
        );
      }
      const thenStmts: HirStmt[] = [];
      for (const s of stmt.thenBranch) {
        const hs = checkStmt(s, scope, diagnostics);
        if (hs) thenStmts.push(hs);
      }
      let elseStmts: HirStmt[] | undefined;
      if (stmt.elseBranch) {
        elseStmts = [];
        for (const s of stmt.elseBranch) {
          const hs = checkStmt(s, scope, diagnostics);
          if (hs) elseStmts.push(hs);
        }
      }
      return { kind: "If", cond: condH, thenStmts, elseStmts, span: stmt.span };
    }
    case "For": {
      const hs = checkExpr(stmt.start, scope, diagnostics);
      const he = checkExpr(stmt.end, scope, diagnostics);
      if (!hs || !he) return undefined;
      const startI = evalStaticInt(hs, scope.consts);
      if (startI === undefined) {
        diagnostics.push(
          diagError("E0305", "For-loop lower bound must be a compile-time integer constant", stmt.start.span, "non-constant loop bound"),
        );
        return undefined;
      }
      const endI = evalStaticInt(he, scope.consts);
      if (endI === undefined) {
        diagnostics.push(
          diagError("E0305", "For-loop upper bound must be a compile-time integer constant", stmt.end.span, "non-constant loop bound"),
        );
        return undefined;
      }
      if (endI < startI || endI - startI > 4096) {
        diagnostics.push(
          diagError(
            "E0305",
            `For-loop range ${startI}..${endI} exceeds deterministic static bound [0..4096]`,
            stmt.span,
            "invalid static loop range",
          ),
        );
        return undefined;
      }
      const prevLocal = scope.locals.get(stmt.varName);
      scope.locals.set(stmt.varName, { kind: "Scalar", dim: DIM_DIMENSIONLESS });
      const bodyStmts: HirStmt[] = [];
      for (const s of stmt.body) {
        const st = checkStmt(s, scope, diagnostics);
        if (st) bodyStmts.push(st);
      }
      if (prevLocal) scope.locals.set(stmt.varName, prevLocal);
      else scope.locals.delete(stmt.varName);
      return { kind: "For", varName: stmt.varName, start: startI, end: endI, body: bodyStmts, span: stmt.span };
    }
    case "Return": {
      const val = checkExpr(stmt.value, scope, diagnostics);
      if (!val) return undefined;
      if (!scope.inFn) {
        diagnostics.push(
          diagError("E0203", "`return` is only valid inside pure `fn` declarations", stmt.span, "unexpected return"),
        );
        return undefined;
      }
      if (scope.expectedReturn && !typesEqual(scope.expectedReturn, val.ty)) {
        diagnostics.push(
          diagError(
            mismatchCode(scope.expectedReturn, val.ty),
            `Return type mismatch: expected ${formatType(scope.expectedReturn)}, found ${formatType(val.ty)}`,
            stmt.value.span,
            `deduced ${formatType(val.ty)}`,
          ),
        );
      }
      scope.sawReturn = true;
      return { kind: "Return", value: val, span: stmt.span };
    }
    case "Expr": {
      const e = checkExpr(stmt.expr, scope, diagnostics);
      return e ? { kind: "Expr", expr: e, span: stmt.span } : undefined;
    }
  }
}

function collectCallsInExpr(expr: HirExpr, out: string[]): void {
  switch (expr.kind) {
    case "VecComponent": collectCallsInExpr(expr.vec, out); break;
    case "Vec3": collectCallsInExpr(expr.x, out); collectCallsInExpr(expr.y, out); collectCallsInExpr(expr.z, out); break;
    case "Quat": collectCallsInExpr(expr.w, out); collectCallsInExpr(expr.x, out); collectCallsInExpr(expr.y, out); collectCallsInExpr(expr.z, out); break;
    case "Mat3": for (const el of expr.elems) collectCallsInExpr(el, out); break;
    case "IfExpr": collectCallsInExpr(expr.cond, out); collectCallsInExpr(expr.thenExpr, out); collectCallsInExpr(expr.elseExpr, out); break;
    case "UnaryNeg": collectCallsInExpr(expr.operand, out); break;
    case "Binary": collectCallsInExpr(expr.left, out); collectCallsInExpr(expr.right, out); break;
    case "Call":
      out.push(expr.callee);
      for (const a of expr.args) collectCallsInExpr(a, out);
      break;
    default: break;
  }
}

function collectCallsInStmts(stmts: HirStmt[], out: string[]): void {
  for (const s of stmts) {
    if (s.kind === "Let" || s.kind === "AssignField" || s.kind === "Return") collectCallsInExpr(s.value, out);
    else if (s.kind === "If") {
      collectCallsInExpr(s.cond, out);
      collectCallsInStmts(s.thenStmts, out);
      if (s.elseStmts) collectCallsInStmts(s.elseStmts, out);
    } else if (s.kind === "For") collectCallsInStmts(s.body, out);
    else if (s.kind === "Expr") collectCallsInExpr(s.expr, out);
  }
}

function makeEmptyScope(
  unitAliases: Map<string, [DimVector, number]>,
  consts: Map<string, HirConst>,
  states: Map<string, HirState>,
  fnSigs: Map<string, FnSig>,
): Scope {
  return {
    unitAliases,
    consts,
    states,
    fnSigs,
    locals: new Map(),
    params: new Map(),
    inStep: false,
    inFn: false,
    inTest: false,
    sawReturn: false,
    assignedNextFields: new Set(),
  };
}

export function analyze(program: Program): { hir: HirProgram; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const unitAliasesMap = new Map<string, [DimVector, number]>();
  const unitAliasesOrder: HirProgram["unitAliases"] = [];
  const constsMap = new Map<string, HirConst>();
  const constsOrder: HirConst[] = [];
  const statesMap = new Map<string, HirState>();
  const statesOrder: HirState[] = [];
  const fnSigs = new Map<string, FnSig>();
  const rawFns: Array<Extract<Item, { kind: "Fn" }>> = [];

  for (const item of program.items) {
    if (item.kind === "UnitAlias") {
      const res = resolveUnit(item.unit, unitAliasesMap, diagnostics);
      if (res) {
        unitAliasesMap.set(item.name, res);
        unitAliasesOrder.push({ name: item.name, dim: res[0], scale: res[1], span: item.span });
      }
    } else if (item.kind === "State") {
      const fields: HirStateField[] = [];
      for (const f of item.fields) {
        const ty = resolveType(f.typeExpr, unitAliasesMap, diagnostics);
        if (ty) fields.push({ name: f.name, ty, span: f.span });
      }
      const hs: HirState = { name: item.name, fields, span: item.span };
      statesMap.set(item.name, hs);
      statesOrder.push(hs);
    } else if (item.kind === "Const") {
      const scope = makeEmptyScope(unitAliasesMap, constsMap, statesMap, fnSigs);
      const val = checkExpr(item.value, scope, diagnostics);
      if (val) {
        let finalTy = val.ty;
        if (item.typeAnn) {
          const expected = resolveType(item.typeAnn, unitAliasesMap, diagnostics);
          if (expected) {
            if (!typesEqual(expected, val.ty)) {
              diagnostics.push(
                diagError(
                  mismatchCode(expected, val.ty),
                  `Mismatch in const '${item.name}': expected ${formatType(expected)}, found ${formatType(val.ty)}`,
                  item.value.span,
                  `deduced ${formatType(val.ty)}`,
                  undefined,
                  [{ span: item.typeAnn.span, message: `expected ${formatType(expected)}`, isPrimary: false }],
                ),
              );
            }
            finalTy = expected;
          }
        }
        const hc: HirConst = {
          name: item.name,
          ty: finalTy,
          scalarValue: evalConstScalar(val, constsMap),
          span: item.span,
        };
        constsMap.set(item.name, hc);
        constsOrder.push(hc);
      }
    } else if (item.kind === "Fn") {
      const paramTys: ValueType[] = [];
      let ok = true;
      for (const p of item.params) {
        const pt = resolveType(p.typeExpr, unitAliasesMap, diagnostics);
        if (pt) paramTys.push(pt);
        else ok = false;
      }
      const retTy = resolveType(item.returnType, unitAliasesMap, diagnostics);
      if (retTy && ok) {
        fnSigs.set(item.name, { params: paramTys, ret: retTy });
        rawFns.push(item);
      }
    }
  }

  const functions: HirFn[] = [];
  for (const f of rawFns) {
    const sig = fnSigs.get(f.name);
    if (!sig) continue;
    const scope = makeEmptyScope(unitAliasesMap, constsMap, statesMap, fnSigs);
    scope.inFn = true;
    scope.currentFn = f.name;
    scope.expectedReturn = sig.ret;
    const hirParams: HirParam[] = [];
    for (let i = 0; i < f.params.length; i++) {
      const p = f.params[i];
      const pt = sig.params[i];
      scope.params.set(p.name, pt);
      hirParams.push({ name: p.name, ty: pt, span: p.span });
    }
    const body: HirStmt[] = [];
    for (const s of f.body) {
      const hs = checkStmt(s, scope, diagnostics);
      if (hs) body.push(hs);
    }
    if (!scope.sawReturn) {
      diagnostics.push(
        diagError("E0203", `Pure function '${f.name}' must end with a \`return\` statement`, f.span, "missing return statement"),
      );
    }
    functions.push({ name: f.name, params: hirParams, returnType: sig.ret, body, span: f.span });
  }

  // Mutual recursion check (E0304)
  const adj = new Map<string, string[]>();
  const fnSpans = new Map<string, Span>();
  for (const f of functions) {
    const calls: string[] = [];
    collectCallsInStmts(f.body, calls);
    adj.set(f.name, calls);
    fnSpans.set(f.name, f.span);
  }
  for (const f of functions) {
    const start = f.name;
    const stack = [...(adj.get(start) ?? [])];
    const visited = new Set<string>();
    while (stack.length > 0) {
      const callee = stack.pop()!;
      if (callee === start) {
        const directSelf = (adj.get(start) ?? []).includes(start) && visited.size === 0;
        if (!directSelf) {
          diagnostics.push(
            diagError(
              "E0304",
              `Mutual recursion involving pure function '${start}' is forbidden`,
              fnSpans.get(start) ?? f.span,
              "cyclic call graph violates static inlining guarantee",
            ),
          );
        }
        break;
      }
      if (!visited.has(callee)) {
        visited.add(callee);
        for (const next of adj.get(callee) ?? []) stack.push(next);
      }
    }
  }

  const systems: HirSystem[] = [];
  const tests: HirTest[] = [];
  const topBindings: TypedBinding[] = [];
  const topLocals = new Map<string, ValueType>();

  for (const item of program.items) {
    if (item.kind === "TopLet") {
      const scope = makeEmptyScope(unitAliasesMap, constsMap, statesMap, fnSigs);
      scope.locals = new Map(topLocals);
      const val = checkExpr(item.value, scope, diagnostics);
      if (val) {
        let finalTy = val.ty;
        if (item.typeAnn) {
          const expected = resolveType(item.typeAnn, unitAliasesMap, diagnostics);
          if (expected) {
            if (!typesEqual(expected, val.ty)) {
              diagnostics.push(
                diagError(
                  mismatchCode(expected, val.ty),
                  `Mismatch in binding '${item.name}': expected ${formatType(expected)}, found ${formatType(val.ty)}`,
                  item.value.span,
                  `deduced ${formatType(val.ty)}`,
                  undefined,
                  [{ span: item.typeAnn.span, message: `annotated as ${formatType(expected)}`, isPrimary: false }],
                ),
              );
            }
            finalTy = expected;
          }
        }
        topLocals.set(item.name, finalTy);
        topBindings.push({ name: item.name, ty: finalTy, span: item.nameSpan });
      }
    } else if (item.kind === "TopExpr") {
      const scope = makeEmptyScope(unitAliasesMap, constsMap, statesMap, fnSigs);
      scope.locals = new Map(topLocals);
      checkExpr(item.expr, scope, diagnostics);
    } else if (item.kind === "System") {
      const scope = makeEmptyScope(unitAliasesMap, constsMap, statesMap, fnSigs);
      let dtParam = "dt";
      for (const p of item.params) {
        const pt = resolveType(p.typeExpr, unitAliasesMap, diagnostics);
        if (pt) {
          scope.params.set(p.name, pt);
          dtParam = p.name;
        }
      }
      const prevState = statesMap.get(item.step.prevType);
      if (!prevState) {
        diagnostics.push(
          diagError("E0201", `Unknown state '${item.step.prevType}'`, item.step.prevTypeSpan, "unknown state"),
        );
        continue;
      }
      if (item.step.prevType !== item.step.nextType) {
        diagnostics.push(
          diagError(
            "E0203",
            "Double-buffered step states must share the same type",
            item.step.nextTypeSpan,
            `expected '${item.step.prevType}'`,
            undefined,
            [{ span: item.step.prevTypeSpan, message: `prev is '${item.step.prevType}'`, isPrimary: false }],
          ),
        );
      }
      scope.params.set(item.step.prevName, { kind: "StateRef", stateName: prevState.name, isNext: false });
      scope.params.set(item.step.nextName, { kind: "StateRef", stateName: prevState.name, isNext: true });
      scope.inStep = true;
      scope.systemName = item.name;
      scope.prevName = item.step.prevName;
      scope.nextName = item.step.nextName;
      scope.stateName = prevState.name;

      const hirStmts: HirStmt[] = [];
      for (const s of item.step.stmts) {
        const hs = checkStmt(s, scope, diagnostics);
        if (hs) hirStmts.push(hs);
      }
      for (const f of prevState.fields) {
        if (!scope.assignedNextFields.has(f.name)) {
          diagnostics.push(
            diagWarning(
              "W0301",
              `Output field '${item.step.nextName}.${f.name}' is never written in step`,
              item.step.span,
              `missing assignment to \`${item.step.nextName}.${f.name}\``,
              `Add \`${item.step.nextName}.${f.name} = ${item.step.prevName}.${f.name};\` to preserve it across ticks.`,
            ),
          );
        }
      }
      systems.push({
        name: item.name,
        dtParam,
        prevName: item.step.prevName,
        nextName: item.step.nextName,
        stateName: prevState.name,
        stmts: hirStmts,
        span: item.span,
      });
    } else if (item.kind === "Test") {
      const scope = makeEmptyScope(unitAliasesMap, constsMap, statesMap, fnSigs);
      scope.inTest = true;
      const body: HirStmt[] = [];
      for (const s of item.body) {
        const hs = checkStmt(s, scope, diagnostics);
        if (hs) body.push(hs);
      }
      tests.push({ name: item.name, body, span: item.span });
    }
  }

  return {
    hir: {
      unitAliases: unitAliasesOrder,
      consts: constsOrder,
      states: statesOrder,
      functions,
      systems,
      tests,
      topBindings,
    },
    diagnostics,
  };
}
