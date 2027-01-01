import { z } from 'zod'

// Only known codes and names may reach a diagnostic or a local evidence file.
// HMRC's feedback API can echo the full originating device and user details.
const reason = z.enum(['DUPLICATE_SUBMISSION', 'VRN_INVALID', 'INVALID_VRN', 'INVALID_PERIODKEY',
  'TAX_PERIOD_NOT_ENDED', 'CLIENT_OR_AGENT_NOT_AUTHORISED', 'NOT_FINALISED', 'INVALID_PAYLOAD',
  'INVALID_CREDENTIALS', 'NOT_FOUND', 'MATCHING_RESOURCE_NOT_FOUND', 'INVALID_REQUEST',
  'PERIOD_KEY_INVALID', 'DATE_RANGE_TOO_LARGE', 'RULE_INSOLVENT_TRADER', 'MESSAGE_THROTTLED_OUT',
  'RESOURCE_FORBIDDEN', 'VAT_NET_VALUE', 'VAT_TOTAL', 'invalid_grant', 'invalid_client'])

export function errorCode(body: unknown) {
  const parsed = z.object({
    code: z.unknown(), error: z.unknown(), errors: z.array(z.object({ code: z.unknown() })).optional(),
  }).safeParse(body)
  if (!parsed.success) return ''
  const { code, error, errors } = parsed.data
  const codes = [code, error, ...(errors ?? []).map(item => item.code)]
    .map(value => reason.safeParse(value)).flatMap(result => result.success ? [result.data] : [])
  return codes.includes('DUPLICATE_SUBMISSION') ? 'DUPLICATE_SUBMISSION' : codes[0] ?? ''
}

const header = z.string().regex(/^gov-(?:client|vendor)-[a-z-]+$/i)
const issue = z.object({
  code: z.string().regex(/^[A-Z_]{1,64}$/), headers: z.array(header).min(1),
})
const validation = z.object({
  code: z.enum(['VALID_HEADERS', 'INVALID_HEADERS', 'POTENTIALLY_INVALID_HEADERS']),
  errors: z.array(issue).default([]), warnings: z.array(issue).default([]),
})

export function checkHeaders(body: unknown) {
  const parsed = validation.safeParse(body)
  if (!parsed.success) return 'Invalid response from the HMRC header validator.'
  const { code, errors, warnings } = parsed.data
  if (code === 'VALID_HEADERS' && !errors.length && !warnings.length) return
  const details = [...errors, ...warnings].map(item => [item.code, ...item.headers].join(' '))
  return ['Check the HMRC fraud prevention headers.', code, ...details].join(' ')
}

export function summariseFeedback(body: unknown, vrn: string) {
  const result = z.object({
    requests: z.array(z.object({
      path: z.string(), method: z.string(), requestTimestamp: z.string().datetime({ offset: true }),
      code: z.union([validation.shape.code, z.literal('NO_HEADERS')]), headers: z.array(z.object({
        header, code: z.string().regex(/^[A-Z_]{1,64}$/),
      })),
    })),
  }).safeParse(body)
  if (!result.success) return
  const base = '/organisations/vat/' + vrn
  return result.data.requests.flatMap(row => {
    const endpoint = row.path === base + '/obligations' && row.method === 'GET' ? 'obligations'
      : row.path === base + '/returns' && row.method === 'POST' ? 'submit'
        : row.path.startsWith(base + '/returns/') && row.method === 'GET' ? 'view' : undefined
    return endpoint ? [{
      endpoint, at: row.requestTimestamp, code: row.code,
      issues: row.headers.filter(item => item.code !== 'VALID_HEADER'),
    }] : []
  })
}

export function receiptHeaders(headers: Headers) {
  function identifier(key: string) {
    const value = headers.get(key)
    return value && /^[a-zA-Z0-9.,+ :/_-]{1,128}$/.test(value) ? value : null
  }
  return {
    receiptId: identifier('Receipt-ID'), receiptTimestamp: identifier('Receipt-Timestamp'),
    correlationId: identifier('X-CorrelationId'),
  }
}

export function ukDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London' }).format(now)
}
