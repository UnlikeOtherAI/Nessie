import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { openPeriods, vatFigures, vatReceipt, type VatFigures, type VatPeriod } from './vat-return.js'

const api = 'https://test-api.service.hmrc.gov.uk'
const login = 'https://test-www.tax.service.gov.uk/oauth/authorize'
export const callback = 'http://localhost:5467/hmrc/callback'
const scopes = ['read:vat', 'write:vat']
const accept = 'application/vnd.hmrc.1.0+json'

export type SandboxTransport = (url: string, init: RequestInit) => Promise<Response>
export type SandboxOptions = {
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

async function grant(clientId: string, authorise: SandboxOptions['authorise']) {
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

const rejected = z.object({
  code: z.enum(['DUPLICATE_SUBMISSION', 'VRN_INVALID', 'INVALID_VRN', 'INVALID_PERIODKEY',
    'TAX_PERIOD_NOT_ENDED', 'CLIENT_OR_AGENT_NOT_AUTHORISED', 'NOT_FINALISED', 'INVALID_PAYLOAD',
    'INVALID_CREDENTIALS', 'NOT_FOUND', 'MATCHING_RESOURCE_NOT_FOUND', 'INVALID_REQUEST',
    'PERIOD_KEY_INVALID', 'DATE_RANGE_TOO_LARGE', 'RULE_INSOLVENT_TRADER']),
})

const validation = z.object({
  code: z.enum(['VALID_HEADERS', 'INVALID_HEADERS', 'POTENTIALLY_INVALID_HEADERS']),
  errors: z.array(z.object({ headers: z.array(z.string().regex(/^gov-(?:client|vendor)-[a-z-]+$/i)) })).optional(),
  warnings: z.array(z.object({ headers: z.array(z.string().regex(/^gov-(?:client|vendor)-[a-z-]+$/i)) })).optional(),
})

async function connect(options: SandboxOptions) {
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
    const result = rejected.safeParse(body)
    return { body, status: response.status, headers: response.headers, code: result.success ? result.data.code : '' }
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
    if (!device['Gov-Client-Connection-Method']
      || Object.keys(device).some(key => !/^Gov-(?:Client|Vendor)-[A-Za-z-]+$/.test(key))) {
      throw new SandboxError('Invalid device headers.')
    }
    return { ...device, Accept: accept, Authorization: authorization }
  }

  const app = await getToken({ grant_type: 'client_credentials' })
  const check = await request('/test/fraud-prevention-headers/validate', { headers: headers(app) })
  const result = validation.safeParse(check)
  if (!result.success) throw new SandboxError('Invalid response from the HMRC header validator.')
  const { code, errors = [], warnings = [] } = result.data
  if (code !== 'VALID_HEADERS' || errors.length || warnings.length) {
    const names = [...errors, ...warnings].flatMap(issue => issue.headers)
    throw new SandboxError(['Check the HMRC fraud prevention headers.', code, ...names].join(' '))
  }

  const user = await getToken(await grant(clientId, options.authorise))
  const base = '/organisations/vat/' + testVrn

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
    return 'Check the sandbox return before resubmitting.'
  }

  return {
    async periods() {
      const body = await request(base + '/obligations?status=O', { headers: headers(user) })
      try {
        return openPeriods(body, new Date().toISOString().slice(0, 10))
      } catch {
        throw new SandboxError('HMRC did not return a valid list of VAT periods.')
      }
    },
    async submit(periodKey: string, figures: VatFigures) {
      const init = {
        method: 'POST',
        headers: { ...headers(user), 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodKey, ...figures, finalised: true }),
      }
      const response = await exchange(base + '/returns', init).catch(() => undefined)
      if (response?.status === 201) {
        const receipt = vatReceipt(response.body, response.headers)
        if (receipt) return receipt
      }
      if (response && response.status >= 400 && response.status < 500 && response.status !== 408) {
        const detail = response.code === 'DUPLICATE_SUBMISSION' ? ' ' + await readBack(periodKey, figures) : ''
        throw new SandboxError(`HMRC rejected the test return (${response.status} ${response.code}).` + detail)
      }
      throw new SandboxError('Test submission outcome unknown. ' + await readBack(periodKey, figures))
    },
  }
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
  return { status: 'submitted', period: selected, figures, receipt } as const
}
