import { FINANCE_SCRIPT_MAX_EXPR_DEPTH } from '@nessie/schemas/finance-cfo-sandbox'

/**
 * Pure, bounded recursive-descent arithmetic & expression parser/evaluator.
 * Zero eval, zero new Function, zero vm, zero I/O, zero prototype traversal.
 */

export const BLOCKED_IDENTIFIERS: ReadonlySet<string> = new Set([
  '__proto__', 'prototype', 'constructor', 'process', 'global', 'import', 'require',
  'eval', 'Function', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
])

const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set(['sum', 'count', 'round', 'abs', 'min', 'max'])

export class SafeExpressionError extends Error {
  override readonly name = 'SafeExpressionError'
}

type Decimal = { readonly coeff: bigint; readonly scale: number }

const ZERO_DEC: Decimal = { coeff: 0n, scale: 0 }
const MAX_DIV_SCALE = 18

const pow10 = (n: number): bigint => 10n ** BigInt(n)

function normalizeDecimal(coeff: bigint, scale: number): Decimal {
  if (coeff === 0n) return ZERO_DEC
  let c = coeff
  let s = scale
  while (s > 0 && c % 10n === 0n) {
    c /= 10n
    s -= 1
  }
  return { coeff: c, scale: s }
}

function parseDecimalString(raw: string): Decimal {
  const trimmed = raw.trim().toLowerCase()
  const sign = trimmed.startsWith('-') ? -1n : 1n
  const unsigned = trimmed.startsWith('-') || trimmed.startsWith('+') ? trimmed.slice(1) : trimmed
  const [mantissa = '0', expPart] = unsigned.split('e')
  const exp = expPart ? Number.parseInt(expPart, 10) : 0
  const dotIdx = mantissa.indexOf('.')
  const fracLen = dotIdx >= 0 ? mantissa.length - dotIdx - 1 : 0
  const digits = dotIdx >= 0 ? mantissa.slice(0, dotIdx) + mantissa.slice(dotIdx + 1) : mantissa
  let coeff = sign * BigInt(digits || '0')
  let scale = fracLen - exp
  if (scale < 0) {
    coeff *= pow10(-scale)
    scale = 0
  }
  return normalizeDecimal(coeff, scale)
}

function decimalFromNumber(value: number): Decimal {
  if (!Number.isFinite(value)) throw new SafeExpressionError('Non-finite numeric value')
  return value === 0 ? ZERO_DEC : parseDecimalString(String(value))
}

function decimalAdd(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale)
  const ac = a.scale === scale ? a.coeff : a.coeff * pow10(scale - a.scale)
  const bc = b.scale === scale ? b.coeff : b.coeff * pow10(scale - b.scale)
  return normalizeDecimal(ac + bc, scale)
}

const decimalNeg = (d: Decimal): Decimal => (d.coeff === 0n ? ZERO_DEC : { coeff: -d.coeff, scale: d.scale })
const decimalSub = (a: Decimal, b: Decimal): Decimal => decimalAdd(a, decimalNeg(b))
const decimalMul = (a: Decimal, b: Decimal): Decimal => normalizeDecimal(a.coeff * b.coeff, a.scale + b.scale)
const decimalAbs = (d: Decimal): Decimal => (d.coeff < 0n ? decimalNeg(d) : d)

function divRoundHalfUp(num: bigint, den: bigint): bigint {
  const neg = (num < 0n) !== (den < 0n)
  const absNum = num < 0n ? -num : num
  const absDen = den < 0n ? -den : den
  let q = absNum / absDen
  if ((absNum % absDen) * 2n >= absDen) q += 1n
  return neg ? -q : q
}

function decimalDiv(a: Decimal, b: Decimal): Decimal {
  if (b.coeff === 0n) throw new SafeExpressionError('Division by zero')
  const targetScale = Math.max(MAX_DIV_SCALE, a.scale, b.scale)
  const shift = b.scale - a.scale + targetScale
  const num = shift >= 0 ? a.coeff * pow10(shift) : a.coeff
  const den = shift >= 0 ? b.coeff : b.coeff * pow10(-shift)
  return normalizeDecimal(divRoundHalfUp(num, den), targetScale)
}

function decimalRoundHalfUp(d: Decimal, digits: number): Decimal {
  if (d.coeff === 0n || d.scale <= digits) return d
  return normalizeDecimal(divRoundHalfUp(d.coeff, pow10(d.scale - digits)), digits)
}

function decimalCompare(a: Decimal, b: Decimal): number {
  const diff = decimalSub(a, b).coeff
  return diff < 0n ? -1 : diff > 0n ? 1 : 0
}

function decimalToNumber(d: Decimal): number {
  if (d.coeff === 0n) return 0
  if (d.scale === 0) return Number(d.coeff)
  const neg = d.coeff < 0n
  const digits = (neg ? -d.coeff : d.coeff).toString()
  const str = digits.length > d.scale
    ? `${digits.slice(0, digits.length - d.scale)}.${digits.slice(digits.length - d.scale)}`
    : `0.${'0'.repeat(d.scale - digits.length)}${digits}`
  return Number(neg ? `-${str}` : str)
}

type Token =
  | { kind: 'number'; raw: string; value: number }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'dot' }
  | { kind: 'comma' }
  | { kind: 'eof' }

function assertAllowedIdentifier(ident: string): void {
  if (BLOCKED_IDENTIFIERS.has(ident)) {
    throw new SafeExpressionError(`Forbidden identifier rejected: "${ident}"`)
  }
}

const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9'
const isIdentStart = (ch: string): boolean =>
  (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_'
const isIdentPart = (ch: string): boolean => isIdentStart(ch) || isDigit(ch)

const SINGLE_CHAR_TOKENS: Readonly<Record<string, Token>> = {
  '+': { kind: 'op', value: '+' },
  '-': { kind: 'op', value: '-' },
  '*': { kind: 'op', value: '*' },
  '/': { kind: 'op', value: '/' },
  '(': { kind: 'lparen' },
  ')': { kind: 'rparen' },
  '.': { kind: 'dot' },
  ',': { kind: 'comma' },
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < source.length) {
    const ch = source[i]!
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i += 1
      continue
    }
    const prev = tokens[tokens.length - 1]
    const afterDot = prev?.kind === 'dot'
    const afterPathToken = prev?.kind === 'ident' || prev?.kind === 'number'
    if (afterDot && isDigit(ch)) {
      let end = i
      while (end < source.length && isDigit(source[end]!)) end += 1
      const raw = source.slice(i, end)
      tokens.push({ kind: 'number', raw, value: Number(raw) })
      i = end
      continue
    }
    if (isDigit(ch) || (!afterPathToken && ch === '.' && i + 1 < source.length && isDigit(source[i + 1]!))) {
      let end = i
      let hasDot = false
      while (end < source.length) {
        const cur = source[end]!
        if (isDigit(cur)) {
          end += 1
        } else if (cur === '.' && !hasDot && end + 1 < source.length && isDigit(source[end + 1]!)) {
          hasDot = true
          end += 1
        } else {
          break
        }
      }
      const raw = source.slice(i, end)
      const value = Number(raw)
      if (!Number.isFinite(value)) {
        throw new SafeExpressionError(`Invalid numeric literal at position ${i}`)
      }
      tokens.push({ kind: 'number', raw, value })
      i = end
      continue
    }
    if (isIdentStart(ch)) {
      let end = i + 1
      while (end < source.length && isIdentPart(source[end]!)) end += 1
      const ident = source.slice(i, end)
      assertAllowedIdentifier(ident)
      tokens.push({ kind: 'ident', value: ident })
      i = end
      continue
    }
    const single = SINGLE_CHAR_TOKENS[ch]
    if (single) {
      tokens.push(single)
      i += 1
    } else {
      throw new SafeExpressionError(`Unexpected character "${ch}" at position ${i}`)
    }
  }
  tokens.push({ kind: 'eof' })
  return tokens
}

type ExprNode =
  | { kind: 'number'; decimal: Decimal }
  | { kind: 'path'; segments: string[] }
  | { kind: 'unary'; op: '+' | '-'; operand: ExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/'; left: ExprNode; right: ExprNode }
  | { kind: 'call'; name: string; args: ExprNode[] }

class Parser {
  private pos = 0

  constructor(private readonly tokens: readonly Token[]) {}

  parse(): ExprNode {
    const node = this.parseAddSub(1)
    if (this.peek().kind !== 'eof') {
      throw new SafeExpressionError('Unexpected trailing tokens in expression')
    }
    return node
  }

  private peek(): Token {
    return this.tokens[this.pos] ?? { kind: 'eof' }
  }

  private consume(): Token {
    const tok = this.peek()
    this.pos += 1
    return tok
  }

  private checkDepth(depth: number): void {
    if (depth > FINANCE_SCRIPT_MAX_EXPR_DEPTH) {
      throw new SafeExpressionError(
        `Expression exceeds maximum nesting depth of ${FINANCE_SCRIPT_MAX_EXPR_DEPTH}`,
      )
    }
  }

  private parseAddSub(depth: number): ExprNode {
    this.checkDepth(depth)
    let left = this.parseMulDiv(depth + 1)
    while (true) {
      const tok = this.peek()
      if (tok.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
        this.consume()
        const right = this.parseMulDiv(depth + 1)
        left = { kind: 'binary', op: tok.value, left, right }
      } else {
        break
      }
    }
    return left
  }

  private parseMulDiv(depth: number): ExprNode {
    this.checkDepth(depth)
    let left = this.parseUnary(depth + 1)
    while (true) {
      const tok = this.peek()
      if (tok.kind === 'op' && (tok.value === '*' || tok.value === '/')) {
        this.consume()
        const right = this.parseUnary(depth + 1)
        left = { kind: 'binary', op: tok.value, left, right }
      } else {
        break
      }
    }
    return left
  }

  private parseUnary(depth: number): ExprNode {
    this.checkDepth(depth)
    const tok = this.peek()
    if (tok.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
      this.consume()
      return { kind: 'unary', op: tok.value, operand: this.parseUnary(depth + 1) }
    }
    return this.parsePrimary(depth + 1)
  }

  private parsePrimary(depth: number): ExprNode {
    this.checkDepth(depth)
    const tok = this.peek()
    if (tok.kind === 'number') {
      this.consume()
      return { kind: 'number', decimal: parseDecimalString(tok.raw) }
    }
    if (tok.kind === 'lparen') {
      this.consume()
      const inner = this.parseAddSub(depth + 1)
      if (this.consume().kind !== 'rparen') {
        throw new SafeExpressionError('Unclosed parenthesis in expression')
      }
      return inner
    }
    if (tok.kind === 'ident') {
      this.consume()
      assertAllowedIdentifier(tok.value)
      if (this.peek().kind === 'lparen') {
        if (!ALLOWED_FUNCTIONS.has(tok.value)) {
          throw new SafeExpressionError(`Function "${tok.value}" is not permitted`)
        }
        this.consume()
        const args: ExprNode[] = []
        if (this.peek().kind !== 'rparen') {
          args.push(this.parseAddSub(depth + 1))
          while (this.peek().kind === 'comma') {
            this.consume()
            args.push(this.parseAddSub(depth + 1))
          }
        }
        if (this.consume().kind !== 'rparen') {
          throw new SafeExpressionError(`Unclosed argument list for "${tok.value}"`)
        }
        return { kind: 'call', name: tok.value, args }
      }
      const segments = [tok.value]
      while (this.peek().kind === 'dot') {
        this.consume()
        const next = this.consume()
        if (next.kind === 'ident') {
          assertAllowedIdentifier(next.value)
          segments.push(next.value)
        } else if (next.kind === 'number' && Number.isInteger(next.value) && next.value >= 0) {
          segments.push(String(next.value))
        } else {
          throw new SafeExpressionError('Expected property name or index after "."')
        }
      }
      return { kind: 'path', segments }
    }
    throw new SafeExpressionError('Unexpected token in expression')
  }
}

function readOwnProperty(target: unknown, key: string): unknown {
  assertAllowedIdentifier(key)
  if (Array.isArray(target)) {
    if (key === 'length' || key === 'count') return target.length
    const index = Number(key)
    if (Number.isInteger(index) && index >= 0 && index < target.length) {
      return target[index]
    }
    return undefined
  }
  if (target && typeof target === 'object') {
    if (!Object.prototype.hasOwnProperty.call(target, key)) {
      return undefined
    }
    return (target as Record<string, unknown>)[key]
  }
  return undefined
}

function resolvePath(root: Record<string, unknown>, segments: readonly string[]): unknown {
  const first = segments[0]
  if (!first) throw new SafeExpressionError('Empty path reference')
  assertAllowedIdentifier(first)
  if (!Object.prototype.hasOwnProperty.call(root, first)) {
    throw new SafeExpressionError(`Unknown root identifier "${first}"`)
  }
  let current: unknown = root[first]
  for (let i = 1; i < segments.length; i += 1) {
    const key = segments[i]!
    const next = readOwnProperty(current, key)
    if (next === undefined) {
      throw new SafeExpressionError(`Path "${segments.join('.')}" could not be resolved at "${key}"`)
    }
    current = next
  }
  return current
}

function evaluateSumPath(root: Record<string, unknown>, segments: readonly string[]): Decimal {
  if (segments.length >= 2) {
    const parentPath = segments.slice(0, -1)
    const field = segments[segments.length - 1]!
    assertAllowedIdentifier(field)
    const collection = resolvePath(root, parentPath)
    if (Array.isArray(collection)) {
      let total = ZERO_DEC
      for (const item of collection) {
        const val = readOwnProperty(item, field)
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          throw new SafeExpressionError(`sum(${segments.join('.')}) encountered non-numeric "${field}"`)
        }
        total = decimalAdd(total, decimalFromNumber(val))
      }
      return total
    }
  }
  const direct = resolvePath(root, segments)
  if (Array.isArray(direct)) {
    let total = ZERO_DEC
    for (const item of direct) {
      if (typeof item !== 'number' || !Number.isFinite(item)) {
        throw new SafeExpressionError(`sum(${segments.join('.')}) encountered non-numeric element`)
      }
      total = decimalAdd(total, decimalFromNumber(item))
    }
    return total
  }
  if (typeof direct === 'number' && Number.isFinite(direct)) return decimalFromNumber(direct)
  throw new SafeExpressionError(`sum(${segments.join('.')}) requires a collection or number`)
}

function evaluateCall(name: string, args: readonly ExprNode[], root: Record<string, unknown>): Decimal {
  if (name === 'count') {
    if (args.length !== 1 || args[0]?.kind !== 'path') {
      throw new SafeExpressionError('count() requires exactly one collection path argument')
    }
    const target = resolvePath(root, args[0].segments)
    if (!Array.isArray(target)) {
      throw new SafeExpressionError(`count(${args[0].segments.join('.')}) requires an array`)
    }
    return { coeff: BigInt(target.length), scale: 0 }
  }
  if (name === 'sum') {
    if (args.length === 0) throw new SafeExpressionError('sum() requires at least one argument')
    if (args.length === 1 && args[0]?.kind === 'path') return evaluateSumPath(root, args[0].segments)
    let total = ZERO_DEC
    for (const arg of args) total = decimalAdd(total, evaluateNode(arg, root))
    return total
  }
  if (name === 'abs') {
    if (args.length !== 1) throw new SafeExpressionError('abs() requires exactly one argument')
    return decimalAbs(evaluateNode(args[0]!, root))
  }
  if (name === 'round') {
    if (args.length < 1 || args.length > 2) throw new SafeExpressionError('round() requires 1 or 2 arguments')
    const value = evaluateNode(args[0]!, root)
    const digits = args[1] ? Math.trunc(decimalToNumber(evaluateNode(args[1], root))) : 2
    if (!Number.isFinite(digits) || digits < 0 || digits > 8) {
      throw new SafeExpressionError('round() digits must be between 0 and 8')
    }
    return decimalRoundHalfUp(value, digits)
  }
  if (name === 'min' || name === 'max') {
    if (args.length === 0) throw new SafeExpressionError(`${name}() requires at least one argument`)
    const vals = args.map(arg => evaluateNode(arg, root))
    return vals.reduce((best, cur) => {
      const cmp = decimalCompare(cur, best)
      return (name === 'min' ? cmp < 0 : cmp > 0) ? cur : best
    })
  }
  throw new SafeExpressionError(`Function "${name}" is not permitted`)
}

function evaluateNode(node: ExprNode, root: Record<string, unknown>): Decimal {
  if (node.kind === 'number') return node.decimal
  if (node.kind === 'path') {
    const value = resolvePath(root, node.segments)
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new SafeExpressionError(`Path "${node.segments.join('.')}" did not resolve to a finite number`)
    }
    return decimalFromNumber(value)
  }
  if (node.kind === 'unary') {
    const operand = evaluateNode(node.operand, root)
    return node.op === '-' ? decimalNeg(operand) : operand
  }
  if (node.kind === 'binary') {
    const left = evaluateNode(node.left, root)
    const right = evaluateNode(node.right, root)
    if (node.op === '+') return decimalAdd(left, right)
    if (node.op === '-') return decimalSub(left, right)
    if (node.op === '*') return decimalMul(left, right)
    return decimalDiv(left, right)
  }
  return evaluateCall(node.name, node.args, root)
}

export function evaluateSafeExpression(expr: string, root: Record<string, unknown>): number {
  const trimmed = expr.trim()
  if (trimmed.length === 0) throw new SafeExpressionError('Expression is empty')
  const ast = new Parser(tokenize(trimmed)).parse()
  const result = decimalToNumber(evaluateNode(ast, root))
  if (!Number.isFinite(result)) {
    throw new SafeExpressionError('Expression evaluated to a non-finite number')
  }
  return result
}
