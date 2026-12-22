import { Span } from "./span.js";

export interface Program {
  items: Item[];
}

export type Item =
  | { kind: "UnitAlias"; name: string; nameSpan: Span; unit: UnitExpr; span: Span }
  | { kind: "Const"; name: string; nameSpan: Span; typeAnn?: TypeExpr; value: Expr; span: Span }
  | { kind: "State"; name: string; nameSpan: Span; fields: StateField[]; span: Span }
  | {
      kind: "Fn";
      name: string;
      nameSpan: Span;
      params: Param[];
      returnType: TypeExpr;
      body: Stmt[];
      span: Span;
    }
  | {
      kind: "System";
      name: string;
      nameSpan: Span;
      params: Param[];
      step: StepBlock;
      span: Span;
    }
  | { kind: "Test"; name: string; nameSpan: Span; body: Stmt[]; span: Span }
  | {
      kind: "TopLet";
      name: string;
      nameSpan: Span;
      typeAnn?: TypeExpr;
      value: Expr;
      span: Span;
    }
  | { kind: "TopExpr"; expr: Expr; span: Span };

export interface StateField {
  name: string;
  nameSpan: Span;
  typeExpr: TypeExpr;
  span: Span;
}

export interface Param {
  name: string;
  nameSpan: Span;
  typeExpr: TypeExpr;
  span: Span;
}

export interface StepBlock {
  prevName: string;
  prevType: string;
  prevTypeSpan: Span;
  nextName: string;
  nextType: string;
  nextTypeSpan: Span;
  stmts: Stmt[];
  span: Span;
}

export type UnitExpr =
  | { kind: "One"; span: Span }
  | { kind: "Symbol"; name: string; span: Span }
  | { kind: "Mul"; left: UnitExpr; right: UnitExpr; span: Span }
  | { kind: "Div"; left: UnitExpr; right: UnitExpr; span: Span }
  | { kind: "Pow"; base: UnitExpr; exp: number; span: Span };

export type TypeExpr =
  | { kind: "ScalarUnit"; unit: UnitExpr; span: Span }
  | { kind: "Vec3"; unit: UnitExpr; span: Span }
  | { kind: "Quat"; span: Span }
  | { kind: "Mat3"; unit: UnitExpr; span: Span }
  | { kind: "Mat4"; span: Span };

export type BinOp = "Add" | "Sub" | "Mul" | "Div" | "Pow" | "Eq" | "Ne" | "Lt" | "Le" | "Gt" | "Ge";

export type Stmt =
  | {
      kind: "Let";
      name: string;
      nameSpan: Span;
      typeAnn?: TypeExpr;
      value: Expr;
      span: Span;
    }
  | { kind: "Assign"; target: Expr; value: Expr; span: Span }
  | { kind: "If"; cond: Expr; thenBranch: Stmt[]; elseBranch?: Stmt[]; span: Span }
  | {
      kind: "For";
      varName: string;
      varSpan: Span;
      start: Expr;
      end: Expr;
      body: Stmt[];
      span: Span;
    }
  | { kind: "ForbiddenLoop"; keyword: string; span: Span }
  | { kind: "Return"; value: Expr; span: Span }
  | { kind: "Expr"; expr: Expr; span: Span };

export type Expr =
  | { kind: "Quantity"; value: number; unit?: UnitExpr; span: Span }
  | { kind: "Ident"; name: string; span: Span }
  | { kind: "MemberAccess"; object: Expr; field: string; fieldSpan: Span; span: Span }
  | { kind: "Vec3Lit"; x: Expr; y: Expr; z: Expr; span: Span }
  | { kind: "QuatLit"; w: Expr; x: Expr; y: Expr; z: Expr; span: Span }
  | { kind: "Mat3Lit"; elems: Expr[]; span: Span }
  | { kind: "IfExpr"; cond: Expr; thenExpr: Expr; elseExpr: Expr; span: Span }
  | { kind: "Call"; callee: string; calleeSpan: Span; args: Expr[]; span: Span }
  | { kind: "Neg"; operand: Expr; span: Span }
  | { kind: "Binary"; op: BinOp; left: Expr; right: Expr; span: Span };
