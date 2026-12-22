import { Diagnostic, diagError, Span, spanNew } from "./span.js";

export type TokenKind =
  | "KwUnit"
  | "KwConst"
  | "KwState"
  | "KwFn"
  | "KwSystem"
  | "KwStep"
  | "KwTest"
  | "KwLet"
  | "KwReturn"
  | "KwIf"
  | "KwElse"
  | "KwFor"
  | "KwIn"
  | "KwWhile"
  | "KwLoop"
  | "KwVec3"
  | "KwQuat"
  | "KwMat3"
  | "KwMat4"
  | "Arrow"
  | "DotDot"
  | "EqEq"
  | "BangEq"
  | "LtEq"
  | "GtEq"
  | "LParen"
  | "RParen"
  | "LBrace"
  | "RBrace"
  | "Colon"
  | "Semi"
  | "Comma"
  | "Dot"
  | "Plus"
  | "Minus"
  | "Star"
  | "Slash"
  | "Caret"
  | "Eq"
  | "Lt"
  | "Gt"
  | "Number"
  | "StringLit"
  | "Ident";

export interface SpannedToken {
  kind: TokenKind;
  value: string;
  lexeme: string;
  span: Span;
}

const KEYWORDS: Record<string, TokenKind> = {
  unit: "KwUnit",
  const: "KwConst",
  state: "KwState",
  fn: "KwFn",
  system: "KwSystem",
  step: "KwStep",
  test: "KwTest",
  let: "KwLet",
  return: "KwReturn",
  if: "KwIf",
  else: "KwElse",
  for: "KwFor",
  in: "KwIn",
  while: "KwWhile",
  loop: "KwLoop",
  Vec3: "KwVec3",
  Quat: "KwQuat",
  Mat3: "KwMat3",
  Mat4: "KwMat4",
};

const TWO_CHAR: Record<string, TokenKind> = {
  "->": "Arrow",
  "..": "DotDot",
  "==": "EqEq",
  "!=": "BangEq",
  "<=": "LtEq",
  ">=": "GtEq",
};

const ONE_CHAR: Record<string, TokenKind> = {
  "(": "LParen",
  ")": "RParen",
  "{": "LBrace",
  "}": "RBrace",
  ":": "Colon",
  ";": "Semi",
  ",": "Comma",
  ".": "Dot",
  "+": "Plus",
  "-": "Minus",
  "*": "Star",
  "/": "Slash",
  "^": "Caret",
  "=": "Eq",
  "<": "Lt",
  ">": "Gt",
};

export function lex(source: string): { tokens: SpannedToken[]; diagnostics: Diagnostic[] } {
  const tokens: SpannedToken[] = [];
  const diagnostics: Diagnostic[] = [];
  let i = 0;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    // Line comment
    if (ch === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    // Two-character operators
    if (i + 1 < n) {
      const two = source.slice(i, i + 2);
      const kind = TWO_CHAR[two];
      if (kind) {
        tokens.push({ kind, value: two, lexeme: two, span: spanNew(i, i + 2) });
        i += 2;
        continue;
      }
    }
    // Single-character operators/delimiters
    const oneKind = ONE_CHAR[ch];
    if (oneKind) {
      tokens.push({ kind: oneKind, value: ch, lexeme: ch, span: spanNew(i, i + 1) });
      i++;
      continue;
    }
    // String literal
    if (ch === '"') {
      const start = i;
      i++;
      let closed = false;
      while (i < n) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === '"') {
          i++;
          closed = true;
          break;
        }
        i++;
      }
      const lexeme = source.slice(start, i);
      if (!closed) {
        diagnostics.push(
          diagError("E0101", "Unterminated string literal", spanNew(start, i), "unrecognized lexical token"),
        );
      } else {
        tokens.push({
          kind: "StringLit",
          value: lexeme.slice(1, -1),
          lexeme,
          span: spanNew(start, i),
        });
      }
      continue;
    }
    // Number literal
    if (ch >= "0" && ch <= "9") {
      const start = i;
      while (i < n && source[i] >= "0" && source[i] <= "9") i++;
      if (source[i] === "." && source[i + 1] >= "0" && source[i + 1] <= "9") {
        i++;
        while (i < n && source[i] >= "0" && source[i] <= "9") i++;
      }
      if ((source[i] === "e" || source[i] === "E") && i + 1 < n) {
        let j = i + 1;
        if (source[j] === "+" || source[j] === "-") j++;
        if (j < n && source[j] >= "0" && source[j] <= "9") {
          i = j;
          while (i < n && source[i] >= "0" && source[i] <= "9") i++;
        }
      }
      const lexeme = source.slice(start, i);
      tokens.push({ kind: "Number", value: lexeme, lexeme, span: spanNew(start, i) });
      continue;
    }
    // Identifier / keyword
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_]/.test(source[i])) i++;
      const lexeme = source.slice(start, i);
      const kind = KEYWORDS[lexeme] ?? "Ident";
      tokens.push({ kind, value: lexeme, lexeme, span: spanNew(start, i) });
      continue;
    }
    // Invalid character
    diagnostics.push(
      diagError("E0101", `Invalid character or token '${ch}'`, spanNew(i, i + 1), "unrecognized lexical token"),
    );
    i++;
  }

  return { tokens, diagnostics };
}
