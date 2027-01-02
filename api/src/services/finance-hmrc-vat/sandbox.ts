import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { checkHeaders, errorCode, receiptHeaders, summariseFeedback, ukDate } from './responses.js'
import { receiptEvidence, openPeriods, vatFigures, vatReceipt, type VatFigures, type VatPeriod } from './vat-return.js'

const api = 'https://test-api.service.hmrc.gov.uk'
const login = 'https://test-www.tax.service.gov.uk/oauth/authorize'
export const callback = 'http://localhost:5467/hmrc/callback'
const accept = 'application/vnd.hmrc.1.0+json'

export type SandboxTransport = (url: string, init: RequestInit) => Promise<Response>
export type AttemptResult = {
  status: number | null
  code: string
  identifiers: ReturnType<typeof receiptHeaders>
  receipt?: ReturnType<typeof vatReceipt>
}
export type SandboxOptions = {
  claim?: (key: string, figures: VatFigures) => Promise<(result: AttemptResult) => Promise<void>>
  scenario?: 'NOT_FOUND' | 'DUPLICATE_SUBMISSION' | 'TAX_PERIOD_NOT_ENDED'
  clientId: string
  clientSecret: string
  testVrn: string
  transport: SandboxTransport
  authorise: (url: URL) => Promise<URL>
  deviceHeaders: () => Record<string, string>
}

export class SandboxError extends Error {}

function randomValue() {
  return randomBytes(32).toString('base64url')
}

async function grant(clientId: string, authorise: SandboxOptions['authorise'], scopes: string[]) {
  const state = randomValue()
  const verifier = randomValue()
  const url = new URL(login)
  url.search = new URLSearchParams({
    client_id: clientId, response_type: 'code', scope: scopes.join(' '), redirect_uri: callback,
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString()
  const redirect = await authorise(url)
  const params = redirect.searchParams
  const code = params.get('code')
  if (redirect.origin + redirect.pathname !== callback || redirect.username || redirect.password
    || redirect.hash || params.getAll('state').length !== 1 || params.get('state') !== state
    || params.has('error') || params.getAll('code').length !== 1 || !code) {
    throw new SandboxError('HMRC sandbox authorisation was declined or the callback was invalid.')
  }
  return { grant_type: 'authorization_code', code, redirect_uri: callback, code_verifier: verifier }
}

const token = z.object({
  access_token: z.string().regex(/^[\w.~+/-]+=*$/),
  token_type: z.string().regex(/^bearer$/i),
  scope: z.string().optional(),
})

async function application(options: SandboxOptions, scopes: string[]) {
  const { clientId, clientSecret, testVrn, transport, deviceHeaders } = options
  if (!clientId || !clientSecret || !/^\d{9}$/.test(testVrn)) {
    throw new SandboxError('Set the sandbox client ID, client secret and nine-digit test VRN.')
  }

  // No endpoint overrides, redirects or retries. Do not echo provider bodies
  // or transport errors: either could include credentials or device data.
  async function exchange(path: string, init: RequestInit) {
    const response = await transport(api + path, {
      ...init, redirect: 'manual', signal: AbortSignal.timeout(20_000),
    }).catch(() => { throw new SandboxError('HMRC sandbox connection failed.') })
    const body: unknown = await response.json().catch(() => null)
    return { body, status: response.status, headers: response.headers, code: errorCode(body) }
  }

  async function request(path: string, init: RequestInit) {
    const response = await exchange(path, init)
    if (response.status !== 200) {
      throw new SandboxError(`HMRC sandbox request failed (${response.status} ${response.code}).`)
    }
    return response.body
  }

  async function getToken(fields: Record<string, string>) {
    const body = await request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }).toString(),
    })
    const result = token.safeParse(body)
    if (!result.success || (fields.grant_type === 'authorization_code'
      && !scopes.every(scope => result.data.scope?.split(' ').includes(scope)))) {
      throw new SandboxError('HMRC did not grant the required sandbox access.')
    }
    return 'Bearer ' + result.data.access_token
  }

  function headers(authorization: string) {
    const device = deviceHeaders()
    if (device['Gov-Client-Connection-Method'] !== 'DESKTOP_APP_DIRECT'
      || Object.keys(device).some(key => !/^Gov-(?:Client|Vendor)-[A-Za-z-]+$/.test(key))) {
      throw new SandboxError('Invalid device headers.')
    }
    return { ...device, Accept: accept, Authorization: authorization }
  }

  const app = await getToken({ grant_type: 'client_credentials' })
  const check = await request('/test/fraud-prevention-headers/validate', { headers: headers(app) })
  const problem = checkHeaders(check)
  if (problem) throw new SandboxError(problem)
  return { exchange, request, getToken, headers, app }
}

export async function checkVatSandbox(options: SandboxOptions, feedback: boolean) {
  const { request, app } = await application(options, [])
  if (!feedback) return 'Desktop headers passed the standalone check. No VAT return was sent.'
  const data = await request('/test/fraud-prevention-headers/vat-mtd/validation-feedback?connectionMethod=DESKTOP_APP_DIRECT',
    { headers: { Authorization: app, Accept: accept } })
  const summary = summariseFeedback(data, options.testVrn)
  if (!summary?.length) throw new SandboxError('No usable feedback found for this test organisation.')
  return summary
}

async function connect(options: SandboxOptions, readOnly = false) {
  const scopes = readOnly ? ['read:vat'] : ['read:vat', 'write:vat']
  const { exchange, request, getToken, headers } = await application(options, scopes)
  const user = await getToken(await grant(options.clientId, options.authorise, scopes))
  const base = '/organisations/vat/' + options.testVrn

  // Sandbox obligations are canned. Only View VAT Return can tell us whether
  // this period already contains a submission. It cannot prove who sent it.
  async function readBack(periodKey: string, figures: VatFigures) {
    try {
      const body = await request(base + '/returns/' + encodeURIComponent(periodKey), { headers: headers(user) })
      const values = z.record(z.unknown()).parse(body)
      if (values.periodKey === periodKey && Object.keys(figures).every(key => typeof values[key] === 'number')) {
        return Object.entries(figures).every(([key, value]) => values[key] === value)
          ? 'HMRC has a return with matching figures. Do not resend.'
          : 'HMRC has a return with different figures. Investigate before taking action.'
      }
    } catch {
      // No record or a failed read is not evidence that the POST failed.
    }
    return 'Could not verify a stored return. Do not resend. Use --reconcile or check with HMRC.'
  }

  return {
    readBack,
    async periods() {
      const response = await exchange(base + '/obligations?status=O', { headers: {
        ...headers(user), ...(options.scenario === 'NOT_FOUND' ? { 'Gov-Test-Scenario': 'NOT_FOUND' } : {}),
      } })
      if (response.status === 404 && response.code === 'NOT_FOUND') return []
      if (response.status !== 200) throw new SandboxError('Obligations failed. ' + response.status + ' ' + response.code)
      try {
        return openPeriods(response.body, ukDate())
      } catch {
        throw new SandboxError('HMRC did not return a valid list of VAT periods.')
      }
    },
    async submit(periodKey: string, figures: VatFigures) {
      const init = {
        method: 'POST',
        headers: {
          ...headers(user), 'Content-Type': 'application/json',
          ...(options.scenario && options.scenario !== 'NOT_FOUND' ? { 'Gov-Test-Scenario': options.scenario } : {}),
        },
        body: JSON.stringify({ periodKey, ...figures, finalised: true }),
      }
      const finish = await options.claim?.(periodKey, figures)
      const response = await exchange(base + '/returns', init).catch(() => undefined)
      const receipt = response?.status === 201 ? vatReceipt(response.body, response.headers) : undefined
      const identifiers = response?.status === 201
        ? receiptEvidence(response.body, response.headers) : receiptHeaders(response?.headers ?? new Headers())
      try {
        await finish?.({ status: response?.status ?? null, code: response?.code ?? '', identifiers, receipt })
      } catch {
        throw new SandboxError('Attempt recorded but receipt storage failed. Do not resend. Use --reconcile. '
          + JSON.stringify(receipt ?? identifiers))
      }
      if (receipt) return receipt
      const evidence = ' ' + JSON.stringify(identifiers)
      if (response?.status === 201) {
        throw new SandboxError('HMRC returned 201 Created with an incomplete receipt. Do not resend.'
          + evidence + ' ' + await readBack(periodKey, figures))
      }
      if (response && response.status >= 400 && response.status < 500 && response.code
        && ![408, 429].includes(response.status)) {
        const detail = response.code === 'DUPLICATE_SUBMISSION' ? ' ' + await readBack(periodKey, figures) : ''
        throw new SandboxError('HMRC rejected the test return (' + response.status + ' ' + response.code + ').'
          + evidence + detail)
      }
      throw new SandboxError('Test submission outcome unknown.' + evidence + ' ' + await readBack(periodKey, figures))
    },
  }
}

export async function reconcileVatSandbox(options: SandboxOptions, periodKey: string, figures: VatFigures) {
  if (!/^[A-Z0-9#]{4}$/.test(periodKey)) throw new SandboxError('Invalid period in local record.')
  return (await connect(options, true)).readBack(periodKey, figures)
}

type Review = {
  choose: (periods: readonly VatPeriod[]) => Promise<number | undefined>
  confirm: (period: VatPeriod, figures: VatFigures) => Promise<boolean>
}

function dates({ start, end, due }: VatPeriod): VatPeriod {
  return Object.freeze({ start, end, due })
}

/** A single run owns a single authorisation, period selection and declaration. */
export async function runVatSandbox(options: SandboxOptions, boxes: Record<string, number>, review: Review) {
  const figures = vatFigures(boxes)
  const client = await connect(options)
  const periods = await client.periods()
  if (!periods.length) return { status: 'no_periods' } as const
  const index = await review.choose(Object.freeze(periods.map(dates)))
  if (index === undefined) return { status: 'cancelled' } as const
  const period = periods[index]
  if (!Number.isInteger(index) || !period) throw new SandboxError('Invalid period selection.')
  const selected = dates(period)
  if (await review.confirm(selected, figures) !== true) return { status: 'cancelled' } as const
  const current = (await client.periods()).find(row => row.periodKey === period.periodKey)
  if (!current || current.start !== period.start || current.end !== period.end || current.due !== period.due) {
    throw new SandboxError('The selected VAT period changed. Review the periods again.')
  }
  const receipt = await client.submit(period.periodKey, figures)
  const comparison = options.claim ? await client.readBack(period.periodKey, figures) : undefined
  return { status: 'submitted', period: selected, figures, receipt, comparison } as const
}
