import { createHash } from 'node:crypto'
import {
  FINANCE_SCRIPT_MAX_ASSERTIONS,
  FINANCE_SCRIPT_MAX_BYTES,
  type FinanceVerificationAssertion,
  type FinanceVerificationAssertionResult,
  type FinanceVerificationOp,
  type FinanceVerificationScriptRequest,
  type FinanceVerificationScriptResult,
} from '@nessie/schemas/finance-cfo-sandbox'
import type { CountryTaxCalculationResult } from '@nessie/schemas/finance-country-tax'
import {
  createDefaultCountryFinanceRegistry,
  type CountryFinanceRegistry,
} from '../finance-country/index.js'
import {
  ZERO_DECIMAL,
  decimalAbs,
  decimalAdd,
  decimalCompare,
  decimalFromNumber,
  decimalRoundHalfUp,
  decimalSub,
  decimalToNumber,
  parseDecimalString,
  type Decimal,
} from '../finance-money/decimal.js'
import {
  evaluateSafeExpressionDecimal,
  SafeExpressionError,
} from './verification-expr.js'

const OP_TOKEN_MAP: readonly { token: string; op: FinanceVerificationOp }[] = [
  { token: '~=', op: 'approx' },
  { token: '==', op: '==' },
  { token: '!=', op: '!=' },
  { token: '<=', op: '<=' },
  { token: '>=', op: '>=' },
  { token: '<', op: '<' },
  { token: '>', op: '>' },
]

export type ParsedScriptOutput = {
  assertions: FinanceVerificationAssertion[]
  errors: { id: string; label: string; error: string }[]
}

function findComparisonOp(
  body: string,
): { left: string; op: FinanceVerificationOp; right: string } | null {
  for (const { token, op } of OP_TOKEN_MAP) {
    const idx = body.indexOf(token)
    if (idx > 0) {
      const left = body.slice(0, idx).trim()
      const right = body.slice(idx + token.length).trim()
      if (left.length > 0 && right.length > 0) {
        return { left, op, right }
      }
    }
  }
  return null
}

/**
 * Parse a declarative verification script containing only `assert` lines,
 * blank lines, and `#` comments. Rejects all imperative statements.
 */
export function parseVerificationScriptText(scriptText: string): ParsedScriptOutput {
  const assertions: FinanceVerificationAssertion[] = []
  const errors: { id: string; label: string; error: string }[] = []

  if (Buffer.byteLength(scriptText, 'utf8') > FINANCE_SCRIPT_MAX_BYTES) {
    return {
      assertions,
      errors: [{
        id: 'script_size',
        label: 'Script size limit',
        error: `Script exceeds maximum size of ${FINANCE_SCRIPT_MAX_BYTES} bytes`,
      }],
    }
  }

  const lines = scriptText.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1
    const rawLine = lines[i]!.trim()
    if (rawLine.length === 0 || rawLine.startsWith('#')) continue

    const hashIdx = rawLine.indexOf('#')
    const label = hashIdx >= 0 ? rawLine.slice(hashIdx + 1).trim() : `Line ${lineNo}`
    const statement = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim()

    if (!statement.startsWith('assert ') && !statement.startsWith('assert\t')) {
      errors.push({
        id: `line_${lineNo}`,
        label: label || `Line ${lineNo}`,
        error: `Line ${lineNo}: only "assert" statements are permitted`,
      })
      continue
    }

    if (assertions.length + errors.length >= FINANCE_SCRIPT_MAX_ASSERTIONS) {
      errors.push({
        id: 'assertion_limit',
        label: 'Assertion limit',
        error: `Script exceeds maximum of ${FINANCE_SCRIPT_MAX_ASSERTIONS} assertions`,
      })
      break
    }

    const body = statement.slice('assert'.length).trim()
    const split = findComparisonOp(body)
    if (!split) {
      errors.push({
        id: `line_${lineNo}`,
        label: label || `Line ${lineNo}`,
        error: `Line ${lineNo}: missing valid comparison operator (==, !=, ~=, <=, >=, <, >)`,
      })
      continue
    }

    let expectedExpr = split.right
    let tolerance: number | undefined
    const tolMatch = /\s+tol\s+([^\s]+)$/i.exec(expectedExpr)
    if (tolMatch) {
      const parsedTol = Number(tolMatch[1])
      if (!Number.isFinite(parsedTol) || parsedTol < 0) {
        errors.push({
          id: `line_${lineNo}`,
          label: label || `Line ${lineNo}`,
          error: `Line ${lineNo}: invalid tolerance value "${tolMatch[1]}"`,
        })
        continue
      }
      tolerance = parsedTol
      expectedExpr = expectedExpr.slice(0, tolMatch.index).trim()
    }

    if (expectedExpr.length === 0) {
      errors.push({
        id: `line_${lineNo}`,
        label: label || `Line ${lineNo}`,
        error: `Line ${lineNo}: missing expected expression`,
      })
      continue
    }

    assertions.push({
      id: `line_${lineNo}`,
      label: label || `Line ${lineNo}`,
      actualExpr: split.left,
      op: split.op,
      expectedExpr,
      ...(tolerance !== undefined ? { tolerance } : {}),
    })
  }

  return { assertions, errors }
}

const DEFAULT_APPROX_TOLERANCE: Decimal = parseDecimalString('0.01')

function compareDecimalValues(
  actual: Decimal,
  expected: Decimal,
  op: FinanceVerificationOp,
  tolerance?: number,
): boolean {
  const tol = tolerance !== undefined
    ? decimalFromNumber(tolerance)
    : (op === 'approx' ? DEFAULT_APPROX_TOLERANCE : ZERO_DECIMAL)
  const absDiff = decimalAbs(decimalSub(actual, expected))
  if (op === 'approx') return decimalCompare(absDiff, tol) <= 0
  if (op === '==') return tol.coeff > 0n ? decimalCompare(absDiff, tol) <= 0 : decimalCompare(actual, expected) === 0
  if (op === '!=') return tol.coeff > 0n ? decimalCompare(absDiff, tol) > 0 : decimalCompare(actual, expected) !== 0
  if (op === '<=') return decimalCompare(actual, decimalAdd(expected, tol)) <= 0
  if (op === '>=') return decimalCompare(actual, decimalSub(expected, tol)) >= 0
  if (op === '<') return decimalCompare(actual, expected) < 0
  return decimalCompare(actual, expected) > 0
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeValue)
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {}
    const record = value as Record<string, unknown>
    for (const key of Object.keys(record).sort()) {
      if (record[key] !== undefined) sorted[key] = canonicalizeValue(record[key])
    }
    return sorted
  }
  return value
}

export function computeCanonicalDigest(value: unknown): string {
  const canonical = JSON.stringify(canonicalizeValue(value))
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

function buildEvaluationContext(
  request: FinanceVerificationScriptRequest,
  result: CountryTaxCalculationResult,
): Record<string, unknown> {
  const inputRows = request.inputRows ?? request.dataset.invoices
  const outputRows = request.transformedRows
  return {
    input: {
      ...request.dataset,
      rows: inputRows,
    },
    output: {
      ...result,
      ...(outputRows !== undefined ? { rows: outputRows } : {}),
    },
    vat: result.vat,
    corporateTax: result.corporateTax,
    payroll: result.payroll,
    personalAndDistribution: result.personalAndDistribution,
    invoices: request.dataset.invoices,
    receipts: request.dataset.receipts,
    employees: request.dataset.employees,
    exports: result.exports,
    ...(outputRows !== undefined ? { rows: outputRows } : {}),
  }
}

function formatAssertionError(err: unknown, hasTransformedRows: boolean): string {
  const msg = err instanceof Error ? err.message : 'Expression evaluation failed'
  if (!hasTransformedRows && /^Path "(?:output\.rows|rows)(?:\.|")/.test(msg)) {
    return 'Path "output.rows" requires transformedRows to be supplied'
  }
  return msg
}

export function buildVerificationSummary(
  result: CountryTaxCalculationResult,
): FinanceVerificationScriptResult['summary'] {
  return {
    netVatPayable: result.vat.netVatPayable,
    totalCorporateTax: result.corporateTax.totalCorporateTax,
    totalEmployerCost: result.payroll.totalEmployerCost,
    totalEmployeeNetPay: result.payroll.totalEmployeeNetPay,
    dividendTaxWithheld: result.personalAndDistribution.dividendTaxWithheld,
  }
}

export function evaluateVerificationAssertions(
  request: FinanceVerificationScriptRequest,
  computedResult: CountryTaxCalculationResult,
): FinanceVerificationAssertionResult[] {
  const ctx = buildEvaluationContext(request, computedResult)
  const results: FinanceVerificationAssertionResult[] = []
  const assertions: FinanceVerificationAssertion[] = [...(request.assertions ?? [])]

  if (request.scriptText) {
    const parsed = parseVerificationScriptText(request.scriptText)
    assertions.push(...parsed.assertions)
    for (const err of parsed.errors) {
      results.push({
        id: err.id,
        label: err.label,
        passed: false,
        actual: null,
        expected: null,
        delta: null,
        error: err.error,
      })
    }
  }

  if (assertions.length === 0 && results.length === 0) {
    return [{
      id: 'empty_assertions',
      label: 'Assertions required',
      passed: false,
      actual: null,
      expected: null,
      delta: null,
      error: 'At least one assertion is required.',
    }]
  }

  if (assertions.length > FINANCE_SCRIPT_MAX_ASSERTIONS) {
    return [
      ...results,
      {
        id: 'assertion_limit',
        label: 'Assertion limit',
        passed: false,
        actual: null,
        expected: null,
        delta: null,
        error: `Script exceeds maximum of ${FINANCE_SCRIPT_MAX_ASSERTIONS} assertions`,
      },
    ]
  }

  const hasTransformedRows = request.transformedRows !== undefined
  for (const assertion of assertions) {
    const label = assertion.label ?? assertion.id
    let actual: number | null = null
    let expected: number | null = null
    try {
      const actualDec = evaluateSafeExpressionDecimal(assertion.actualExpr, ctx)
      actual = decimalToNumber(actualDec)
      if (!Number.isFinite(actual)) {
        throw new SafeExpressionError('Expression evaluated to a non-finite number')
      }
      let expectedDec: Decimal
      if (assertion.expected !== undefined) {
        expectedDec = decimalFromNumber(assertion.expected)
        expected = assertion.expected
      } else if (assertion.expectedExpr) {
        expectedDec = evaluateSafeExpressionDecimal(assertion.expectedExpr, ctx)
        expected = decimalToNumber(expectedDec)
        if (!Number.isFinite(expected)) {
          throw new SafeExpressionError('Expected expression evaluated to a non-finite number')
        }
      } else {
        throw new SafeExpressionError(`Assertion "${assertion.id}" has neither expected nor expectedExpr`)
      }
      const delta = decimalToNumber(decimalRoundHalfUp(decimalSub(actualDec, expectedDec), 6))
      const passed = compareDecimalValues(actualDec, expectedDec, assertion.op, assertion.tolerance)
      results.push({ id: assertion.id, label, passed, actual, expected, delta })
    } catch (err) {
      const error = formatAssertionError(err, hasTransformedRows)
      results.push({ id: assertion.id, label, passed: false, actual, expected, delta: null, error })
    }
  }

  return results
}

export function runFinanceVerificationScript(
  request: FinanceVerificationScriptRequest,
  registry: CountryFinanceRegistry = createDefaultCountryFinanceRegistry(),
): FinanceVerificationScriptResult {
  const start = performance.now()
  const handler = registry.get(request.countryCode)
  const { result } = handler.calculateTaxSuite({
    ...request.dataset,
    countryCode: request.countryCode,
    taxYear: request.taxYear,
  })
  const results = evaluateVerificationAssertions(request, result)
  const passedCount = results.filter(r => r.passed).length
  const failedCount = results.length - passedCount
  const durationMs = Number((performance.now() - start).toFixed(3))
  const summary = buildVerificationSummary(result)
  const inputDigest = computeCanonicalDigest({
    countryCode: request.countryCode,
    taxYear: request.taxYear,
    dataset: request.dataset,
    inputRows: request.inputRows ?? request.dataset.invoices,
  })
  const outputDigest = computeCanonicalDigest({
    summary,
    transformedRows: request.transformedRows ?? null,
  })

  return {
    name: request.name,
    countryCode: request.countryCode,
    taxYear: request.taxYear,
    passed: failedCount === 0 && passedCount > 0,
    passedCount,
    failedCount,
    totalCount: results.length,
    durationMs,
    results,
    summary,
    inputDigest,
    outputDigest,
  }
}
