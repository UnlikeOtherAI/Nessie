/**
 * Structural regex safety analyzer for user-supplied spreadsheet find/replace
 * patterns. Without RE2, V8 executes backtracking NFA matching on the main
 * event loop, so we parse the pattern token-by-token and refuse every shape
 * capable of super-linear backtracking:
 *  - backreferences (`\1`-`\9`, `\k<name>`)
 *  - lookarounds (`(?=`, `(?!`, `(?<=`, `(?<!`)
 *  - star-height > 1 (any quantifier wrapping a subexpression that already
 *    contains a quantifier, including `{m,n}` and `?` inside `+`/`*`/`{m,n}`)
 *  - repeated alternations (any quantifier with max > 1 on a group with `|`)
 *  - chained unbounded quantifiers (> 3 unbounded quantifiers in one branch)
 */

type Quantifier = { unbounded: boolean; maxGtOne: boolean; variable: boolean }

const MAX_UNBOUNDED_IN_BRANCH = 3
const MAX_VARIABLE_IN_BRANCH = 12
const MAX_FINITE_REPEAT = 100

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

const skipCharacterClass = (pattern: string, start: number): number => {
  let i = start + 1
  if (pattern[i] === '^') i += 1
  if (pattern[i] === ']') i += 1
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

const skipEscape = (pattern: string, start: number): { next: number; unsafe: boolean } => {
  const ch = pattern[start + 1]
  if (ch === undefined) return { next: start + 1, unsafe: false }
  if (ch >= '1' && ch <= '9') return { next: start + 2, unsafe: true }
  if (ch === 'k' && pattern[start + 2] === '<') return { next: start + 3, unsafe: true }
  if (ch === 'x') return { next: start + 4, unsafe: false }
  if (ch === 'u') {
    if (pattern[start + 2] === '{') {
      const close = pattern.indexOf('}', start + 3)
      return { next: close === -1 ? pattern.length : close + 1, unsafe: false }
    }
    return { next: start + 6, unsafe: false }
  }
  if ((ch === 'p' || ch === 'P') && pattern[start + 2] === '{') {
    const close = pattern.indexOf('}', start + 3)
    return { next: close === -1 ? pattern.length : close + 1, unsafe: false }
  }
  if (ch === 'c') return { next: start + 3, unsafe: false }
  return { next: start + 2, unsafe: false }
}

type GroupSummary = {
  hasQuantifier: boolean
  hasAlternation: boolean
  maxUnbounded: number
  maxVariable: number
}

const parseGroup = (
  pattern: string,
  start: number,
  isRoot: boolean,
): { next: number; summary: GroupSummary } | null => {
  let i = start
  let hasQuantifier = false
  let hasAlternation = false
  let branchUnbounded = 0
  let maxUnbounded = 0
  let branchVariable = 0
  let maxVariable = 0
  let prevAtomQuantified = false
  let prevAtomSummary: GroupSummary | null = null

  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === ')') {
      maxUnbounded = Math.max(maxUnbounded, branchUnbounded)
      maxVariable = Math.max(maxVariable, branchVariable)
      return { next: i + 1, summary: { hasQuantifier, hasAlternation, maxUnbounded, maxVariable } }
    }
    if (ch === '|') {
      hasAlternation = true
      maxUnbounded = Math.max(maxUnbounded, branchUnbounded)
      maxVariable = Math.max(maxVariable, branchVariable)
      branchUnbounded = 0
      branchVariable = 0
      prevAtomQuantified = false
      prevAtomSummary = null
      i += 1
      continue
    }

    const q = readQuantifier(pattern, i)
    if (q) {
      // Reject chained quantifiers (e.g. `a++`, `a{1,2}+`) and any nested quantifier.
      if (prevAtomQuantified) return null
      if (prevAtomSummary) {
        if (prevAtomSummary.hasQuantifier && q.quantifier.maxGtOne) return null
        if (prevAtomSummary.hasAlternation && q.quantifier.maxGtOne) return null
      }
      hasQuantifier = true
      prevAtomQuantified = true
      if (q.quantifier.unbounded) {
        branchUnbounded += 1
        if (branchUnbounded > MAX_UNBOUNDED_IN_BRANCH) return null
      }
      if (q.quantifier.variable) {
        branchVariable += 1
        if (branchVariable > MAX_VARIABLE_IN_BRANCH) return null
      }
      i = q.next
      continue
    }

    prevAtomQuantified = false
    prevAtomSummary = null

    if (ch === '\\') {
      const escaped = skipEscape(pattern, i)
      if (escaped.unsafe) return null
      i = escaped.next
      continue
    }
    if (ch === '[') {
      i = skipCharacterClass(pattern, i)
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
      if (child.summary.hasQuantifier) hasQuantifier = true
      branchUnbounded += child.summary.maxUnbounded
      branchVariable += child.summary.maxVariable
      if (branchUnbounded > MAX_UNBOUNDED_IN_BRANCH || branchVariable > MAX_VARIABLE_IN_BRANCH) return null
      prevAtomSummary = child.summary
      i = child.next
      continue
    }
    i += 1
  }

  maxUnbounded = Math.max(maxUnbounded, branchUnbounded)
  maxVariable = Math.max(maxVariable, branchVariable)
  void isRoot
  return { next: i, summary: { hasQuantifier, hasAlternation, maxUnbounded, maxVariable } }
}

/** Returns true iff `pattern` stays inside the linear-time safe regex subset. */
export const isSafeRegexPattern = (pattern: string): boolean =>
  parseGroup(pattern, 0, true) !== null
