/**
 * Structural regex safety analyzer for user-supplied spreadsheet find/replace
 * patterns. We parse the pattern token-by-token and refuse shapes capable of
 * catastrophic exponential backtracking, while allowing common linear-safe
 * spreadsheet patterns (e.g. `\d{1,3}(,\d{3})*`, `(cat|dog)+`, `^\s*\w+\s*=\s*\w+`).
 * On Node runtimes, `@nessie/spreadsheet/node` also installs a V8 `vm`
 * hard-timeout runner so polynomial backtracking is pre-empted cleanly.
 */

type Quantifier = { unbounded: boolean; maxGtOne: boolean; variable: boolean }

const MAX_UNBOUNDED_IN_BRANCH = 6
const MAX_VARIABLE_IN_BRANCH = 16
const MAX_FINITE_REPEAT = 100
const HEX_DIGIT = /^[0-9a-fA-F]$/
const ASCII_LETTER = /^[A-Za-z]$/

const readQuantifier = (pattern: string, index: number): { quantifier: Quantifier; next: number } | null => {
  const ch = pattern[index]
  if (ch === '*' || ch === '+') {
    const next = pattern[index + 1] === '?' ? index + 2 : index + 1
    return { quantifier: { unbounded: true, maxGtOne: true, variable: true }, next }
  }
  if (ch === '?') {
    const next = pattern[index + 1] === '?' ? index + 2 : index + 1
    return { quantifier: { unbounded: false, maxGtOne: false, variable: true }, next }
  }
  if (ch === '{') {
    const match = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(index))
    if (!match) return null
    const min = Number.parseInt(match[1] ?? '0', 10)
    const hasComma = match[0].includes(',')
    const maxRaw = match[2]
    const unbounded = hasComma && maxRaw === ''
    const max = unbounded ? Infinity : hasComma ? Number.parseInt(maxRaw ?? '0', 10) : min
    if (!unbounded && (min > MAX_FINITE_REPEAT || max > MAX_FINITE_REPEAT)) {
      return { quantifier: { unbounded: true, maxGtOne: true, variable: true }, next: index + match[0].length }
    }
    const end = index + match[0].length
    const next = pattern[end] === '?' ? end + 1 : end
    return { quantifier: { unbounded, maxGtOne: max > 1, variable: unbounded || min !== max }, next }
  }
  return null
}

/**
 * In ECMAScript RegExp, `[]` and `[^]` are complete character classes — a `]`
 * immediately after `[` or `[^` closes the class rather than acting as a
 * literal (unlike POSIX ERE). Only `\]` escapes a closing bracket.
 */
const skipCharacterClass = (pattern: string, start: number): number => {
  let i = start + 1
  if (pattern[i] === '^') i += 1
  while (i < pattern.length) {
    if (pattern[i] === '\\') {
      i += 2
      continue
    }
    if (pattern[i] === ']') return i + 1
    i += 1
  }
  return i
}

const isHexSlice = (pattern: string, start: number, len: number): boolean => {
  if (start + len > pattern.length) return false
  for (let offset = 0; offset < len; offset += 1) {
    if (!HEX_DIGIT.test(pattern[start + offset] ?? '')) return false
  }
  return true
}

const skipEscape = (pattern: string, start: number): { next: number; unsafe: boolean } => {
  const ch = pattern[start + 1]
  if (ch === undefined) return { next: start + 1, unsafe: false }
  if (ch >= '1' && ch <= '9') return { next: start + 2, unsafe: true }
  if (ch === 'k' && pattern[start + 2] === '<') return { next: start + 3, unsafe: true }
  if (ch === 'x') {
    return { next: isHexSlice(pattern, start + 2, 2) ? start + 4 : start + 2, unsafe: false }
  }
  if (ch === 'u') {
    if (pattern[start + 2] === '{') {
      const close = pattern.indexOf('}', start + 3)
      if (close !== -1 && close > start + 3 && isHexSlice(pattern, start + 3, close - (start + 3))) {
        return { next: close + 1, unsafe: false }
      }
      return { next: start + 2, unsafe: false }
    }
    return { next: isHexSlice(pattern, start + 2, 4) ? start + 6 : start + 2, unsafe: false }
  }
  if ((ch === 'p' || ch === 'P') && pattern[start + 2] === '{') {
    const close = pattern.indexOf('}', start + 3)
    return { next: close === -1 ? start + 2 : close + 1, unsafe: false }
  }
  if (ch === 'c') {
    return {
      next: ASCII_LETTER.test(pattern[start + 2] ?? '') ? start + 3 : start + 2,
      unsafe: false,
    }
  }
  return { next: start + 2, unsafe: false }
}

const PLAIN_LITERAL_ONLY = /^[^\\^$.*+?()[\]{}|]+$/

/**
 * A repeated alternation like `(cat|dog)+` is linear-safe when every branch is
 * a non-empty plain literal string with mutually distinct case-insensitive
 * leading characters — the NFA can never backtrack across branches.
 */
const isDisjointLiteralAlternation = (body: string): boolean => {
  const branches = body.split('|')
  if (branches.length < 2) return false
  const leadingChars = new Set<string>()
  for (const branch of branches) {
    if (branch.length === 0 || !PLAIN_LITERAL_ONLY.test(branch)) return false
    const lead = branch[0]!.toLowerCase()
    if (leadingChars.has(lead)) return false
    leadingChars.add(lead)
  }
  return true
}

const DISJOINT_SHORTHAND_PAIRS = new Set([
  '\\s|\\w', '\\w|\\s',
  '\\s|\\d', '\\d|\\s',
  '\\s|\\S', '\\S|\\s',
  '\\d|\\D', '\\D|\\d',
  '\\w|\\W', '\\W|\\w',
])

const isSinglePlainLiteral = (atom: string): boolean =>
  atom.length === 1 && atom !== '.' && atom !== '^' && atom !== '$'

const isZeroWidthAtom = (atom: string): boolean =>
  atom === '^' || atom === '$' || atom === '\\b' || atom === '\\B'

const areDisjointUnboundedAtoms = (prev: string, curr: string | null): boolean => {
  if (!curr) return false
  if (DISJOINT_SHORTHAND_PAIRS.has(`${prev}|${curr}`)) return true
  if (isSinglePlainLiteral(prev) && isSinglePlainLiteral(curr)) {
    return prev.toLowerCase() !== curr.toLowerCase()
  }
  return false
}

type GroupSummary = {
  hasVariableQuantifier: boolean
  hasUnsafeAlternation: boolean
  maxUnbounded: number
  maxVariable: number
}

const parseGroup = (
  pattern: string,
  start: number,
  isRoot: boolean,
): { next: number; summary: GroupSummary } | null => {
  let i = start
  let hasVariableQuantifier = false
  let hasAlternation = false
  let hasNestedUnsafeAlternation = false
  let branchUnbounded = 0
  let maxUnbounded = 0
  let branchVariable = 0
  let maxVariable = 0
  let prevAtomQuantified = false
  let prevAtomSummary: GroupSummary | null = null
  let pendingAtom: string | null = null
  let lastUnboundedAtom: string | null = null

  const flushUnquantifiedAtom = (): void => {
    if (pendingAtom !== null && !isZeroWidthAtom(pendingAtom)) {
      lastUnboundedAtom = null
    }
    pendingAtom = null
  }

  const buildSummary = (bodyEnd: number): GroupSummary => {
    const hasUnsafeAlternation =
      hasNestedUnsafeAlternation
      || (hasAlternation && !isDisjointLiteralAlternation(pattern.slice(start, bodyEnd)))
    return {
      hasVariableQuantifier,
      hasUnsafeAlternation,
      maxUnbounded: Math.max(maxUnbounded, branchUnbounded),
      maxVariable: Math.max(maxVariable, branchVariable),
    }
  }

  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === ')') {
      return { next: i + 1, summary: buildSummary(i) }
    }
    if (ch === '|') {
      hasAlternation = true
      maxUnbounded = Math.max(maxUnbounded, branchUnbounded)
      maxVariable = Math.max(maxVariable, branchVariable)
      branchUnbounded = 0
      branchVariable = 0
      prevAtomQuantified = false
      prevAtomSummary = null
      pendingAtom = null
      lastUnboundedAtom = null
      i += 1
      continue
    }

    const q = readQuantifier(pattern, i)
    if (q) {
      // Reject chained quantifiers (e.g. `a++`, `a{1,2}+`) and any nested variable quantifier.
      if (prevAtomQuantified) return null
      if (prevAtomSummary) {
        if (prevAtomSummary.hasVariableQuantifier && q.quantifier.maxGtOne) return null
        if (prevAtomSummary.hasUnsafeAlternation && q.quantifier.maxGtOne) return null
      }
      if (q.quantifier.variable) hasVariableQuantifier = true
      prevAtomQuantified = true
      if (q.quantifier.unbounded) {
        if (lastUnboundedAtom !== null && !areDisjointUnboundedAtoms(lastUnboundedAtom, pendingAtom)) {
          return null
        }
        lastUnboundedAtom = pendingAtom ?? 'group'
        branchUnbounded += 1
        if (branchUnbounded > MAX_UNBOUNDED_IN_BRANCH) return null
      } else if (!q.quantifier.variable && pendingAtom !== null && !isZeroWidthAtom(pendingAtom)) {
        lastUnboundedAtom = null
      }
      pendingAtom = null
      if (q.quantifier.variable) {
        branchVariable += 1
        if (branchVariable > MAX_VARIABLE_IN_BRANCH) return null
      }
      i = q.next
      continue
    }

    flushUnquantifiedAtom()
    prevAtomQuantified = false
    prevAtomSummary = null

    if (ch === '\\') {
      const escaped = skipEscape(pattern, i)
      if (escaped.unsafe) return null
      pendingAtom = pattern.slice(i, escaped.next)
      i = escaped.next
      continue
    }
    if (ch === '[') {
      const next = skipCharacterClass(pattern, i)
      pendingAtom = 'class'
      i = next
      continue
    }
    if (ch === '(') {
      let bodyStart = i + 1
      if (pattern[bodyStart] === '?') {
        const kind = pattern[bodyStart + 1]
        if (kind === '=' || kind === '!') return null
        if (kind === '<') {
          const afterLt = pattern[bodyStart + 2]
          if (afterLt === '=' || afterLt === '!') return null
          const closeName = pattern.indexOf('>', bodyStart + 2)
          if (closeName === -1) return null
          bodyStart = closeName + 1
        } else if (kind === ':') {
          bodyStart += 2
        } else {
          // Reject unsupported inline modifiers/flags groups.
          return null
        }
      }
      const child = parseGroup(pattern, bodyStart, false)
      if (!child) return null
      if (child.summary.hasVariableQuantifier) hasVariableQuantifier = true
      if (child.summary.hasUnsafeAlternation) hasNestedUnsafeAlternation = true
      if (child.summary.maxUnbounded > 0) {
        if (lastUnboundedAtom !== null) return null
        lastUnboundedAtom = 'group'
      }
      branchUnbounded += child.summary.maxUnbounded
      branchVariable += child.summary.maxVariable
      if (branchUnbounded > MAX_UNBOUNDED_IN_BRANCH || branchVariable > MAX_VARIABLE_IN_BRANCH) return null
      prevAtomSummary = child.summary
      pendingAtom = 'group'
      i = child.next
      continue
    }
    pendingAtom = ch ?? null
    i += 1
  }

  void isRoot
  return { next: i, summary: buildSummary(i) }
}

/** Returns true iff `pattern` stays inside the safe regex subset. */
export const isSafeRegexPattern = (pattern: string): boolean =>
  parseGroup(pattern, 0, true) !== null
