/** Walk provider MIME iteratively so valid deep/wide mail does not exhaust a read allowance. */
export function* gmailMimeParts<T extends { parts?: T[] }>(root: T | undefined): Generator<T> {
  const pending = root ? [root] : []
  const seen = new Set<T>()
  while (pending.length > 0) {
    const part = pending.pop()!
    if (seen.has(part)) throw new Error('[comms-google] Gmail returned cyclic MIME data')
    seen.add(part)
    yield part
    if (Array.isArray(part.parts)) {
      for (let index = part.parts.length - 1; index >= 0; index -= 1) pending.push(part.parts[index]!)
    }
  }
}
