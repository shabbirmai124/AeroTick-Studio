import { BinOp, Expr, Item, Param, Program, StateField, StepBlock, Stmt, TypeExpr, UnitExpr } from "./ast.js";
import { SpannedToken, TokenKind } from "./lexer.js";
import { Diagnostic, diagError, Span, spanMerge, spanNew } from "./span.js";

type PKind = TokenKind | "TightStar" | "TightSlash";

interface PToken {
  kind: PKind;
  value: string;
  span: Span;
}

function prepareTokens(tokens: SpannedToken[]): PToken[] {
  const out: PToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    const afterNext = tokens[i + 2];
    const isTight =
      (tok.kind === "Star" || tok.kind === "Slash") &&
      prev !== undefined &&
      next !== undefined &&
      prev.span.end === tok.span.start &&
      tok.span.end === next.span.start &&
      (next.kind === "Ident" || next.kind === "KwIn") &&
      !(afterNext && (afterNext.kind === "Dot" || afterNext.kind === "LParen"));
    out.push({
      kind: isTight ? (tok.kind === "Star" ? "TightStar" : "TightSlash") : tok.kind,
      value: tok.value,
      span: tok.span,
    });
  }
  return out;
}

class Parser {
  private pos = 0;
  readonly diagnostics: Diagnostic[] = [];

  constructor(
    private readonly tokens: PToken[],
    private readonly eofOffset: number,
  ) {}

  private peek(offset = 0): PToken | undefined {
    return this.tokens[this.pos + offset];
  }

  private atEnd(): boolean {
    return this.pos >= this.tokens.length;
  }

  private advance(): PToken {
    const tok = this.tokens[this.pos];
    this.pos++;
    return tok;
  }

  private match(kind: PKind): PToken | undefined {
    const tok = this.peek();
    if (tok && tok.kind === kind) {
      this.pos++;
      return tok;
    }
    return undefined;
  }

  private expect(kind: PKind, desc: string): PToken {
    const tok = this.peek();
    if (tok && tok.kind === kind) {
      this.pos++;
      return tok;
    }
    const span = tok ? tok.span : spanNew(this.eofOffset, this.eofOffset);
    const found = tok ? `'${tok.value}'` : "end of input";
    this.diagnostics.push(
      diagError("E0102", `Syntax error: expected ${desc}, found ${found}`, span, "unexpected token"),
    );
    throw new Error("PARSE_SYNC");
  }

  private parseUnit(allowOneAndSpaced: boolean): UnitExpr {
    const parseAtom = (): UnitExpr => {
      const tok = this.peek();
      if (!tok) {
        throw this.syntaxErr("unit symbol");
      }
      if (tok.kind === "Ident" || tok.kind === "KwIn") {
        this.advance();
        return { kind: "Symbol", name: tok.value, span: tok.span };
      }
      if (allowOneAndSpaced && tok.kind === "Number" && tok.value === "1") {
        this.advance();
        return { kind: "One", span: tok.span };
      }
      if (allowOneAndSpaced && tok.kind === "LParen") {
        this.advance();
        const inner = this.parseUnit(true);
        this.expect("RParen", "')'");
        return inner;
      }
      throw this.syntaxErr("unit symbol");
    };

    const parsePow = (): UnitExpr => {
      const base = parseAtom();
      if (this.match("Caret")) {
        const neg = Boolean(this.match("Minus"));
        const numTok = this.expect("Number", "integer exponent");
        const parsed = Number.parseInt(numTok.value, 10);
        if (!Number.isInteger(parsed)) {
          this.diagnostics.push(
            diagError(
              "E0102",
              `Syntax error: unit exponent '${numTok.value}' must be an integer`,
              numTok.span,
              "invalid exponent",
            ),
          );
        }
        const exp = Math.max(-127, Math.min(127, neg ? -parsed : parsed));
        return { kind: "Pow", base, exp, span: spanMerge(base.span, numTok.span) };
      }
      return base;
    };

    let left = parsePow();
    while (true) {
      const tok = this.peek();
      if (!tok) break;
      const isMul =
        tok.kind === "TightStar" || (allowOneAndSpaced && tok.kind === "Star");
      const isDiv =
        tok.kind === "TightSlash" || (allowOneAndSpaced && tok.kind === "Slash");
      if (!isMul && !isDiv) break;
      this.advance();
      const right = parsePow();
      left = isMul
        ? { kind: "Mul", left, right, span: spanMerge(left.span, right.span) }
        : { kind: "Div", left, right, span: spanMerge(left.span, right.span) };
    }
    return left;
  }

  private syntaxErr(expected: string): Error {
    const tok = this.peek();
    const span = tok ? tok.span : spanNew(this.eofOffset, this.eofOffset);
    const found = tok ? `'${tok.value}'` : "end of input";
    this.diagnostics.push(
      diagError("E0102", `Syntax error: expected ${expected}, found ${found}`, span, "unexpected token"),
    );
    return new Error("PARSE_SYNC");
  }

  private parseType(): TypeExpr {
    const tok = this.peek();
    if (!tok) throw this.syntaxErr("type");
    if (tok.kind === "KwVec3") {
      const start = this.advance().span;
      this.expect("Lt", "'<'");
      const unit = this.parseUnit(true);
      const end = this.expect("Gt", "'>'").span;
      return { kind: "Vec3", unit, span: spanMerge(start, end) };
    }
    if (tok.kind === "KwMat3") {
      const start = this.advance().span;
      this.expect("Lt", "'<'");
      const unit = this.parseUnit(true);
      const end = this.expect("Gt", "'>'").span;
      return { kind: "Mat3", unit, span: spanMerge(start, end) };
    }
    if (tok.kind === "KwQuat") {
      return { kind: "Quat", span: this.advance().span };
    }
    if (tok.kind === "KwMat4") {
      return { kind: "Mat4", span: this.advance().span };
    }
    const unit = this.parseUnit(true);
    return { kind: "ScalarUnit", unit, span: unit.span };
  }

  private parseExpr(): Expr {
    return this.parseCmp();
  }

  private parseCmp(): Expr {
    let lhs = this.parseSum();
    while (true) {
      const tok = this.peek();
      let op: BinOp | undefined;
      if (tok?.kind === "EqEq") op = "Eq";
      else if (tok?.kind === "BangEq") op = "Ne";
      else if (tok?.kind === "Lt") op = "Lt";
      else if (tok?.kind === "LtEq") op = "Le";
      else if (tok?.kind === "Gt") op = "Gt";
      else if (tok?.kind === "GtEq") op = "Ge";
      if (!op) break;
      this.advance();
      const rhs = this.parseSum();
      lhs = { kind: "Binary", op, left: lhs, right: rhs, span: spanMerge(lhs.span, rhs.span) };
    }
    return lhs;
  }

  private parseSum(): Expr {
    let lhs = this.parseProduct();
    while (true) {
      const tok = this.peek();
      const op: BinOp | undefined =
        tok?.kind === "Plus" ? "Add" : tok?.kind === "Minus" ? "Sub" : undefined;
      if (!op) break;
      this.advance();
      const rhs = this.parseProduct();
      lhs = { kind: "Binary", op, left: lhs, right: rhs, span: spanMerge(lhs.span, rhs.span) };
    }
    return lhs;
  }

  private parseProduct(): Expr {
    let lhs = this.parseUnary();
    while (true) {
      const tok = this.peek();
      let op: BinOp | undefined;
      if (tok?.kind === "Star" || tok?.kind === "TightStar") op = "Mul";
      else if (tok?.kind === "Slash" || tok?.kind === "TightSlash") op = "Div";
      if (!op) break;
      this.advance();
      const rhs = this.parseUnary();
      lhs = { kind: "Binary", op, left: lhs, right: rhs, span: spanMerge(lhs.span, rhs.span) };
    }
    return lhs;
  }

  private parseUnary(): Expr {
    if (this.match("Minus")) {
      const operand = this.parseUnary();
      return { kind: "Neg", operand, span: operand.span };
    }
    return this.parsePower();
  }

  private parsePower(): Expr {
    let lhs = this.parsePostfix();
    while (this.match("Caret")) {
      const rhs = this.parsePostfix();
      lhs = { kind: "Binary", op: "Pow", left: lhs, right: rhs, span: spanMerge(lhs.span, rhs.span) };
    }
    return lhs;
  }

  private parsePostfix(): Expr {
    let obj = this.parseAtom();
    while (this.match("Dot")) {
      const fieldTok = this.expect("Ident", "field name");
      obj = {
        kind: "MemberAccess",
        object: obj,
        field: fieldTok.value,
        fieldSpan: fieldTok.span,
        span: spanMerge(obj.span, fieldTok.span),
      };
    }
    return obj;
  }

  private parseAtom(): Expr {
    const tok = this.peek();
    if (!tok) throw this.syntaxErr("expression");

    if (tok.kind === "KwVec3") {
      const start = this.advance().span;
      this.expect("LParen", "'('");
      const x = this.parseExpr();
      this.expect("Comma", "','");
      const y = this.parseExpr();
      this.expect("Comma", "','");
      const z = this.parseExpr();
      const end = this.expect("RParen", "')'").span;
      return { kind: "Vec3Lit", x, y, z, span: spanMerge(start, end) };
    }
    if (tok.kind === "KwQuat") {
      const start = this.advance().span;
      this.expect("LParen", "'('");
      const w = this.parseExpr();
      this.expect("Comma", "','");
      const x = this.parseExpr();
      this.expect("Comma", "','");
      const y = this.parseExpr();
      this.expect("Comma", "','");
      const z = this.parseExpr();
      const end = this.expect("RParen", "')'").span;
      return { kind: "QuatLit", w, x, y, z, span: spanMerge(start, end) };
    }
    if (tok.kind === "KwMat3") {
      const start = this.advance().span;
      this.expect("LParen", "'('");
      const elems: Expr[] = [];
      if (this.peek()?.kind !== "RParen") {
        elems.push(this.parseExpr());
        while (this.match("Comma")) {
          if (this.peek()?.kind === "RParen") break;
          elems.push(this.parseExpr());
        }
      }
      const end = this.expect("RParen", "')'").span;
      if (elems.length !== 9) {
        this.diagnostics.push(
          diagError(
            "E0102",
            `Syntax error: Mat3(...) expects 9 elements, found ${elems.length}`,
            spanMerge(start, end),
            "unexpected token",
          ),
        );
        throw new Error("PARSE_SYNC");
      }
      return { kind: "Mat3Lit", elems, span: spanMerge(start, end) };
    }
    if (tok.kind === "KwIf") {
      const start = this.advance().span;
      const cond = this.parseExpr();
      this.expect("LBrace", "'{'");
      const thenExpr = this.parseExpr();
      this.expect("RBrace", "'}'");
      this.expect("KwElse", "'else'");
      this.expect("LBrace", "'{'");
      const elseExpr = this.parseExpr();
      const end = this.expect("RBrace", "'}'").span;
      return { kind: "IfExpr", cond, thenExpr, elseExpr, span: spanMerge(start, end) };
    }
    if (tok.kind === "Number") {
      this.advance();
      const value = Number.parseFloat(tok.value);
      let unit: UnitExpr | undefined;
      const next = this.peek();
      if (next && (next.kind === "Ident" || next.kind === "KwIn")) {
        unit = this.parseUnit(false);
      }
      const span = unit ? spanMerge(tok.span, unit.span) : tok.span;
      return { kind: "Quantity", value, unit, span };
    }
    if (tok.kind === "Ident") {
      const idTok = this.advance();
      if (this.match("LParen")) {
        const args: Expr[] = [];
        if (this.peek()?.kind !== "RParen") {
          args.push(this.parseExpr());
          while (this.match("Comma")) {
            if (this.peek()?.kind === "RParen") break;
            args.push(this.parseExpr());
          }
        }
        const end = this.expect("RParen", "')'").span;
        return {
          kind: "Call",
          callee: idTok.value,
          calleeSpan: idTok.span,
          args,
          span: spanMerge(idTok.span, end),
        };
      }
      return { kind: "Ident", name: idTok.value, span: idTok.span };
    }
    if (tok.kind === "LParen") {
      this.advance();
      const inner = this.parseExpr();
      this.expect("RParen", "')'");
      return inner;
    }

    throw this.syntaxErr("expression");
  }

  private parseBlock(): { stmts: Stmt[]; endSpan: Span } {
    this.expect("LBrace", "'{'");
    const stmts: Stmt[] = [];
    while (!this.atEnd() && this.peek()?.kind !== "RBrace") {
      const s = this.parseStmtRecovered();
      if (s) stmts.push(s);
    }
    const endSpan = this.expect("RBrace", "'}'").span;
    return { stmts, endSpan };
  }

  private parseStmtRecovered(): Stmt | undefined {
    try {
      return this.parseStmt();
    } catch {
      while (!this.atEnd()) {
        const k = this.peek()?.kind;
        if (k === "Semi") {
          this.advance();
          break;
        }
        if (k === "RBrace") break;
        this.advance();
      }
      return undefined;
    }
  }

  private parseStmt(): Stmt {
    const tok = this.peek();
    if (!tok) throw this.syntaxErr("statement");

    if (tok.kind === "KwLet") {
      const start = this.advance().span;
      const nameTok = this.expect("Ident", "variable name");
      let typeAnn: TypeExpr | undefined;
      if (this.match("Colon")) {
        typeAnn = this.parseType();
      }
      this.expect("Eq", "'='");
      const value = this.parseExpr();
      const end = this.expect("Semi", "';'").span;
      return {
        kind: "Let",
        name: nameTok.value,
        nameSpan: nameTok.span,
        typeAnn,
        value,
        span: spanMerge(start, end),
      };
    }
    if (tok.kind === "KwReturn") {
      const start = this.advance().span;
      const value = this.parseExpr();
      const end = this.expect("Semi", "';'").span;
      return { kind: "Return", value, span: spanMerge(start, end) };
    }
    if (tok.kind === "KwIf") {
      const start = this.advance().span;
      const cond = this.parseExpr();
      const thenBlock = this.parseBlock();
      let elseBranch: Stmt[] | undefined;
      let endSpan = thenBlock.endSpan;
      if (this.match("KwElse")) {
        const elseBlock = this.parseBlock();
        elseBranch = elseBlock.stmts;
        endSpan = elseBlock.endSpan;
      }
      return {
        kind: "If",
        cond,
        thenBranch: thenBlock.stmts,
        elseBranch,
        span: spanMerge(start, endSpan),
      };
    }
    if (tok.kind === "KwFor") {
      const startSpan = this.advance().span;
      const varTok = this.expect("Ident", "loop variable");
      this.expect("KwIn", "'in'");
      const start = this.parseExpr();
      this.expect("DotDot", "'..'");
      const end = this.parseExpr();
      const bodyBlock = this.parseBlock();
      return {
        kind: "For",
        varName: varTok.value,
        varSpan: varTok.span,
        start,
        end,
        body: bodyBlock.stmts,
        span: spanMerge(startSpan, bodyBlock.endSpan),
      };
    }
    if (tok.kind === "KwWhile" || tok.kind === "KwLoop") {
      const kwTok = this.advance();
      while (!this.atEnd() && this.peek()?.kind !== "LBrace") {
        this.advance();
      }
      const block = this.parseBlock();
      return {
        kind: "ForbiddenLoop",
        keyword: kwTok.value,
        span: spanMerge(kwTok.span, block.endSpan),
      };
    }

    const first = this.parseExpr();
    if (this.match("Eq")) {
      const value = this.parseExpr();
      const end = this.expect("Semi", "';'").span;
      return { kind: "Assign", target: first, value, span: spanMerge(first.span, end) };
    }
    const end = this.expect("Semi", "';'").span;
    return { kind: "Expr", expr: first, span: spanMerge(first.span, end) };
  }

  private parseParam(): Param {
    const nameTok = this.expect("Ident", "parameter name");
    this.expect("Colon", "':'");
    const typeExpr = this.parseType();
    return {
      name: nameTok.value,
      nameSpan: nameTok.span,
      typeExpr,
      span: spanMerge(nameTok.span, typeExpr.span),
    };
  }

  private parseItem(): Item {
    const tok = this.peek();
    if (!tok) throw this.syntaxErr("declaration");

    if (tok.kind === "KwUnit") {
      const start = this.advance().span;
      const nameTok = this.expect("Ident", "unit alias name");
      this.expect("Eq", "'='");
      const unit = this.parseUnit(true);
      const end = this.expect("Semi", "';'").span;
      return {
        kind: "UnitAlias",
        name: nameTok.value,
        nameSpan: nameTok.span,
        unit,
        span: spanMerge(start, end),
      };
    }
    if (tok.kind === "KwConst") {
      const start = this.advance().span;
      const nameTok = this.expect("Ident", "constant name");
      let typeAnn: TypeExpr | undefined;
      if (this.match("Colon")) {
        typeAnn = this.parseType();
      }
      this.expect("Eq", "'='");
      const value = this.parseExpr();
      const end = this.expect("Semi", "';'").span;
      return {
        kind: "Const",
        name: nameTok.value,
        nameSpan: nameTok.span,
        typeAnn,
        value,
        span: spanMerge(start, end),
      };
    }
    if (tok.kind === "KwState") {
      const start = this.advance().span;
      const nameTok = this.expect("Ident", "state name");
      this.expect("LBrace", "'{'");
      const fields: StateField[] = [];
      while (!this.atEnd() && this.peek()?.kind !== "RBrace") {
        const fTok = this.expect("Ident", "field name");
        this.expect("Colon", "':'");
        const typeExpr = this.parseType();
        const semi = this.expect("Semi", "';'").span;
        fields.push({
          name: fTok.value,
          nameSpan: fTok.span,
          typeExpr,
          span: spanMerge(fTok.span, semi),
        });
      }
      const end = this.expect("RBrace", "'}'").span;
      return {
        kind: "State",
        name: nameTok.value,
        nameSpan: nameTok.span,
        fields,
        span: spanMerge(start, end),
      };
    }
    if (tok.kind === "KwFn") {
      const start = this.advance().span;
      const nameTok = this.expect("Ident", "function name");
      this.expect("LParen", "'('");
      const params: Param[] = [];
      if (this.peek()?.kind !== "RParen") {
        params.push(this.parseParam());
        while (this.match("Comma")) {
          if (this.peek()?.kind === "RParen") break;
          params.push(this.parseParam());
        }
      }
      this.expect("RParen", "')'");
      this.expect("Arrow", "'->'");
      const returnType = this.parseType();
      const bodyBlock = this.parseBlock();
      return {
        kind: "Fn",
        name: nameTok.value,
        nameSpan: nameTok.span,
        params,
        returnType,
        body: bodyBlock.stmts,
        span: spanMerge(start, bodyBlock.endSpan),
      };
    }
    if (tok.kind === "KwSystem") {
      const start = this.advance().span;
      const nameTok = this.expect("Ident", "system name");
      this.expect("LParen", "'('");
      const params: Param[] = [];
      if (this.peek()?.kind !== "RParen") {
        params.push(this.parseParam());
        while (this.match("Comma")) {
          if (this.peek()?.kind === "RParen") break;
          params.push(this.parseParam());
        }
      }
      this.expect("RParen", "')'");
      this.expect("LBrace", "'{'");
      const stepStart = this.expect("KwStep", "'step'").span;
      this.expect("LParen", "'('");
      const prevNameTok = this.expect("Ident", "prev state binding");
      this.expect("Colon", "':'");
      const prevTypeTok = this.expect("Ident", "prev state type");
      this.expect("RParen", "')'");
      this.expect("Arrow", "'->'");
      const nextNameTok = this.expect("Ident", "next state binding");
      this.expect("Colon", "':'");
      const nextTypeTok = this.expect("Ident", "next state type");
      const stepBody = this.parseBlock();
      const sysEnd = this.expect("RBrace", "'}'").span;
      const step: StepBlock = {
        prevName: prevNameTok.value,
        prevType: prevTypeTok.value,
        prevTypeSpan: prevTypeTok.span,
        nextName: nextNameTok.value,
        nextType: nextTypeTok.value,
        nextTypeSpan: nextTypeTok.span,
        stmts: stepBody.stmts,
        span: spanMerge(stepStart, stepBody.endSpan),
      };
      return {
        kind: "System",
        name: nameTok.value,
        nameSpan: nameTok.span,
        params,
        step,
        span: spanMerge(start, sysEnd),
      };
    }
    if (tok.kind === "KwTest") {
      const start = this.advance().span;
      const nameTok = this.expect("StringLit", "test name string");
      const bodyBlock = this.parseBlock();
      return {
        kind: "Test",
        name: nameTok.value,
        nameSpan: nameTok.span,
        body: bodyBlock.stmts,
        span: spanMerge(start, bodyBlock.endSpan),
      };
    }
    if (tok.kind === "KwLet") {
      const start = this.advance().span;
      const nameTok = this.expect("Ident", "binding name");
      let typeAnn: TypeExpr | undefined;
      if (this.match("Colon")) {
        typeAnn = this.parseType();
      }
      this.expect("Eq", "'='");
      const value = this.parseExpr();
      const end = this.expect("Semi", "';'").span;
      return {
        kind: "TopLet",
        name: nameTok.value,
        nameSpan: nameTok.span,
        typeAnn,
        value,
        span: spanMerge(start, end),
      };
    }

    const expr = this.parseExpr();
    const end = this.expect("Semi", "';'").span;
    return { kind: "TopExpr", expr, span: spanMerge(expr.span, end) };
  }

  parseProgram(): Program {
    const items: Item[] = [];
    while (!this.atEnd()) {
      try {
        items.push(this.parseItem());
      } catch {
        while (!this.atEnd()) {
          const k = this.peek()?.kind;
          if (k === "Semi" || k === "RBrace") {
            this.advance();
            break;
          }
          this.advance();
        }
      }
    }
    return { items };
  }
}

export function parse(
  tokens: SpannedToken[],
  eofOffset: number,
): { program: Program; diagnostics: Diagnostic[] } {
  const parser = new Parser(prepareTokens(tokens), eofOffset);
  const program = parser.parseProgram();
  return { program, diagnostics: parser.diagnostics };
}
