// Shared CSV formula-injection neutralization (OWASP CSV Injection).
// Any text cell whose NFKC-normalized value begins with optional whitespace,
// ASCII control characters, or a BOM followed by `=`, `+`, `-`, `@`, or begins
// with a tab/CR/LF is prefixed with a single apostrophe so spreadsheet apps
// treat it as literal text rather than an executable formula.
const CSV_FORMULA_TRIGGER = /^[\s\u0000-\u001f\uFEFF]*[=+\-@]|^[\t\r\n]/u

export const neutralizeCsvText = (value: string): string =>
  value.length > 0 && CSV_FORMULA_TRIGGER.test(value.normalize('NFKC')) ? `'${value}` : value
