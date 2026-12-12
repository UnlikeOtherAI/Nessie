/** Neutralize spreadsheet expressions in untrusted labels, preserving typed numeric values. */
export const cashCsvText = (value: string) =>
  /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(value.normalize('NFKC')) ? "'" + value : value
