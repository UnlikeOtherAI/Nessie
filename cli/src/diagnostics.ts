/** Secrets registered from config are removed even from malformed driver errors. */
const secrets = new Set<string>()

export const registerDiagnosticSecret = (value: string | undefined): void => {
  if (!value) return
  secrets.add(value)
  try {
    const url = new URL(value)
    for (const part of [url.username, url.password, ...url.searchParams.values()]) {
      if (part) {
        secrets.add(part)
        secrets.add(decodeURIComponent(part))
      }
    }
  } catch { /* The full malformed value is still registered. */ }
}

export const safeDiagnosticText = (value: string): string => {
  let text = value
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    text = text.split(secret).join('[redacted]')
  }
  return text
    .replace(/\b(?:postgres(?:ql)?|https?):\/\/[^\s"'<>]+/gi, '[redacted URL]')
    .replace(/\b(password|passwd|token|secret|authorization)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
}

/** Clone SDK payloads, including nested causes/breadcrumbs, without losing event metadata. */
export const sanitizeDiagnostic = <T>(value: T): T => {
  const seen = new WeakSet<object>()
  const visit = (item: unknown, key = ''): unknown => {
    const sensitive = /password|passwd|secret|authorization|cookie|token|database_?url|^(env|stdout|stderr|output|args)$/i
    if (sensitive.test(key)) {
      return '[redacted]'
    }
    if (typeof item === 'string') return safeDiagnosticText(item)
    if (!item || typeof item !== 'object') return item
    if (seen.has(item)) return '[circular]'
    seen.add(item)
    if (Array.isArray(item)) return item.map(entry => visit(entry))
    return Object.fromEntries(Object.getOwnPropertyNames(item).map(name => [name, visit(
      (item as Record<string, unknown>)[name], name,
    )]))
  }
  return visit(value) as T
}

export const safeException = (error: unknown): Error => {
  if (!(error instanceof Error)) return new Error(safeDiagnosticText(String(error)))
  const clean = new Error(safeDiagnosticText(error.message))
  Object.assign(clean, sanitizeDiagnostic(error))
  clean.name = safeDiagnosticText(error.name)
  clean.stack = error.stack ? safeDiagnosticText(error.stack) : undefined
  return clean
}

export const protectConsoleErrors = (): void => {
  const original = console.error.bind(console)
  console.error = (...args: unknown[]) => original(...args.map(arg =>
    arg instanceof Error ? safeException(arg) : sanitizeDiagnostic(arg)))
}
