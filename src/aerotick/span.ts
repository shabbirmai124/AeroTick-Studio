export interface Span {
  start: number;
  end: number;
}

export function spanNew(start: number, end: number): Span {
  return { start, end };
}

export function spanMerge(a: Span, b: Span): Span {
  return {
    start: Math.min(a.start, b.start),
    end: Math.max(a.end, b.end),
  };
}

export type Severity = "error" | "warning";

export interface DiagnosticLabel {
  span: Span;
  message: string;
  isPrimary: boolean;
}

export interface Diagnostic {
  code: string;
  severity: Severity;
  title: string;
  labels: DiagnosticLabel[];
  help?: string;
}

export function diagError(
  code: string,
  title: string,
  span: Span,
  label: string,
  help?: string,
  secondary?: DiagnosticLabel[],
): Diagnostic {
  const labels: DiagnosticLabel[] = [{ span, message: label, isPrimary: true }];
  if (secondary) labels.push(...secondary);
  return { code, severity: "error", title, labels, help };
}

export function diagWarning(
  code: string,
  title: string,
  span: Span,
  label: string,
  help?: string,
): Diagnostic {
  return {
    code,
    severity: "warning",
    title,
    labels: [{ span, message: label, isPrimary: true }],
    help,
  };
}

export function offsetToLineCol(source: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(offset, source.length));
  let line = 0;
  let col = 0;
  for (let i = 0; i < clamped; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      col = 0;
    } else {
      col++;
    }
  }
  return { line, col };
}

export interface StructuredLabel {
  line: number; // 1-indexed
  col: number; // 1-indexed
  width: number;
  lineText: string;
  message: string;
  isPrimary: boolean;
}

export interface StructuredDiagnostic {
  code: string;
  severity: Severity;
  title: string;
  filename: string;
  line: number;
  col: number;
  labels: StructuredLabel[];
  help?: string;
}

export function toStructuredDiagnostic(diag: Diagnostic, filename: string, source: string): StructuredDiagnostic {
  const lines = source.split("\n");
  const primary = diag.labels[0];
  const primaryPos = primary ? offsetToLineCol(source, primary.span.start) : { line: 0, col: 0 };
  const labels: StructuredLabel[] = diag.labels.map((lbl) => {
    const startPos = offsetToLineCol(source, lbl.span.start);
    const endPos = offsetToLineCol(source, Math.max(lbl.span.start, lbl.span.end));
    const lineText = lines[startPos.line] ?? "";
    const width =
      startPos.line === endPos.line
        ? Math.max(1, endPos.col - startPos.col)
        : Math.max(1, lineText.length - startPos.col);
    return {
      line: startPos.line + 1,
      col: startPos.col + 1,
      width,
      lineText,
      message: lbl.message,
      isPrimary: lbl.isPrimary,
    };
  });
  return {
    code: diag.code,
    severity: diag.severity,
    title: diag.title,
    filename,
    line: primaryPos.line + 1,
    col: primaryPos.col + 1,
    labels,
    help: diag.help,
  };
}

export function renderDiagnostic(diag: Diagnostic, filename: string, source: string): string {
  const s = toStructuredDiagnostic(diag, filename, source);
  const headerPrefix = s.severity === "error" ? "Error" : "Warning";
  const out: string[] = [`[${s.code}] ${headerPrefix}: ${s.title}`];
  out.push(`   ,-[${filename}:${s.line}:${s.col}]`);

  let lastLine = -1;
  for (const lbl of s.labels) {
    const lineNo = String(lbl.line).padStart(3, " ");
    const markerChar = lbl.isPrimary ? "^" : "-";
    if (lbl.line !== lastLine) {
      out.push(` ${lineNo} | ${lbl.lineText}`);
      lastLine = lbl.line;
    }
    out.push(`     | ${" ".repeat(lbl.col - 1)}${markerChar.repeat(lbl.width)} ${lbl.message}`);
  }

  if (s.help) {
    out.push(`   = help: ${s.help}`);
  }
  out.push("   `----");
  return out.join("\n") + "\n";
}
