import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { get } from 'node:http'
import { test } from 'node:test'
import { ukDate } from '../src/services/finance-hmrc-vat/responses.js'
import { sandboxAttempts } from './fixtures/finance-hmrc-attempts.js'
import { callback, checkVatSandbox, reconcileVatSandbox, runVatSandbox, type SandboxOptions } from '../src/services/finance-hmrc-vat/sandbox.js'
import { openPeriods, vatFigures, type VatFigures, type VatPeriod } from '../src/services/finance-hmrc-vat/vat-return.js'
import { demoOptions, exampleBoxes } from './fixtures/finance-hmrc-examples.js'
import { confirmDeviceUse, describeDesktop, timezone } from './fixtures/finance-hmrc-desktop.js'
import { authorise } from './fixtures/finance-hmrc-callback.js'

const boxes = exampleBoxes('repayment')
const period = { start: '2018-11-01', end: '2019-01-31', due: '2019-03-07' }
const open = { ...period, status: 'O', periodKey: '#001' }
const accept = { choose: async () => 0, confirm: async () => true }

test('GB payment, repayment and nil examples produce all nine HMRC fields', () => {
  assert.deepEqual(vatFigures(boxes), {
    vatDueSales: 240.10, vatDueAcquisitions: 0, totalVatDue: 240.10, vatReclaimedCurrPeriod: 320.15,
    netVatDue: 80.05, totalValueSalesExVAT: 1200, totalValuePurchasesExVAT: 1600,
    totalValueGoodsSuppliedExVAT: 0, totalAcquisitionsExVAT: 0,
  })
  assert.equal(vatFigures(exampleBoxes('payment')).netVatDue, 160.05)
  assert.ok(Object.values(vatFigures(exampleBoxes('nil'))).every(value => value === 0))
  assert.throws(() => exampleBoxes('custom'))
})

test('credits, acquisitions and fractional pounds reconcile exactly without float subtraction', () => {
  const sample = {
    ...boxes, box1_vat_due_sales: -0.1, box2_vat_due_acquisitions: 0.3, box3_total_vat_due: 0.2,
    box4_vat_reclaimed: 0.1, box5_net_vat: 0.1, box8_eu_supplies_xi: 8, box9_eu_acquisitions_xi: 9,
  }
  assert.equal(vatFigures(sample).totalAcquisitionsExVAT, 9)
  assert.equal(vatFigures(sample).totalValueGoodsSuppliedExVAT, 8)
  const invalid: Record<string, number>[] = [
    { box3_total_vat_due: 0.21 }, { box5_net_vat: -0.1 }, { box1_vat_due_sales: -0.101 },
    { box6_total_sales_ex_vat: 1.1 }, { box7_total_purchases_ex_vat: Infinity },
    { box8_eu_supplies_xi: 10_000_000_000_000 }, { box4_vat_reclaimed: NaN },
    { box4_vat_reclaimed: 100_000_000_001, box5_net_vat: -100_000_000_000.8 },
  ]
  for (const change of invalid) assert.throws(() => vatFigures({ ...sample, ...change }))
  assert.throws(() => vatFigures({}))
})

test('only ended, open HMRC periods are selectable, including historical non-calendar periods', () => {
  const fulfilled = { ...open, status: 'F', periodKey: '18A1', received: '2019-02-03' }
  const candidates = { obligations: [fulfilled, open] }
  assert.deepEqual(openPeriods(candidates, period.end), [])
  assert.deepEqual(openPeriods(candidates, '2019-02-01'), [open])
  for (const invalid of [
    { periodKey: '2026-Q1' }, { periodKey: '../a' }, { received: period.end },
    { start: '2019-02-01' }, { due: '2019-02-29' }, { status: 'X' },
  ]) assert.throws(() => openPeriods({ obligations: [{ ...open, ...invalid }] }, '2020-01-01'))
  assert.throws(() => openPeriods({ obligations: [open, open] }, '2020-01-01'))
})

function intercept(answer: (path: string, init: RequestInit) => Response | undefined) {
  const demo = demoOptions()
  const paths: string[] = []
  const options: SandboxOptions = {
    ...demo,
    transport: async (url, init) => {
      const target = new URL(url)
      const path = target.pathname + target.search
      paths.push(path)
      assert.equal(target.origin, 'https://test-api.service.hmrc.gov.uk')
      assert.equal(init.redirect, 'manual')
      assert.ok(init.signal)
      return answer(path, init) ?? demo.transport(url, init)
    },
  }
  return { options, paths }
}

test('application token checks device data, PKCE binds the user grant and review controls the only POST', async () => {
  let challenge = ''
  let deviceReads = 0
  const { options, paths } = intercept((path, init) => {
    if (path === '/oauth/token') {
      const form = new URLSearchParams(String(init.body))
      assert.equal(form.get('client_id'), 'offline')
      assert.equal(form.get('client_secret'), 'offline')
      if (form.get('grant_type') === 'client_credentials') {
        return Response.json({ token_type: 'Bearer', access_token: 'application' })
      }
      assert.equal(form.get('grant_type'), 'authorization_code')
      assert.equal(form.get('redirect_uri'), callback)
      assert.equal(form.get('code'), 'offline')
      assert.equal(createHash('sha256').update(form.get('code_verifier')!).digest('base64url'), challenge)
      return Response.json({ token_type: 'bearer', access_token: 'user', scope: 'write:vat read:vat' })
    }
    const headers = new Headers(init.headers)
    assert.equal(headers.get('Accept'), 'application/vnd.hmrc.1.0+json')
    assert.equal(headers.get('Gov-Client-Connection-Method'), 'DESKTOP_APP_DIRECT')
    if (path === '/test/fraud-prevention-headers/validate') {
      assert.equal(headers.get('Authorization'), 'Bearer application')
      return Response.json({ code: 'VALID_HEADERS' })
    }
    assert.equal(headers.get('Authorization'), 'Bearer user')
    if (path.endsWith('/obligations?status=O')) return Response.json({ obligations: [open] })
    assert.equal(path, '/organisations/vat/000000000/returns')
    assert.equal(init.method, 'POST')
    assert.equal(headers.get('Content-Type'), 'application/json')
    assert.deepEqual(JSON.parse(String(init.body)), { periodKey: '#001', ...vatFigures(boxes), finalised: true })
    return Response.json({ processingDate: '2019-02-02T12:00:00.000+0000', formBundleNumber: '000000000012',
      paymentIndicator: 'BANK', ignored: 'private' }, {
      status: 201, headers: { 'Receipt-ID': 'id', 'X-CorrelationId': 'test-correlation' },
    })
  })
  options.deviceHeaders = () => {
    deviceReads++
    return demoOptions().deviceHeaders()
  }
  options.authorise = async url => {
    assert.equal(url.origin + url.pathname, 'https://test-www.tax.service.gov.uk/oauth/authorize')
    assert.equal(url.searchParams.get('scope'), 'read:vat write:vat')
    assert.equal(url.searchParams.get('redirect_uri'), callback)
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
    assert.ok(!url.searchParams.has('client_secret'))
    challenge = url.searchParams.get('code_challenge')!
    return demoOptions().authorise(url)
  }
  const input = { ...boxes }
  const result = await runVatSandbox(options, input, {
    choose: async periods => {
      assert.deepEqual(periods, [period])
      return 0
    },
    confirm: async (selected: VatPeriod, figures: VatFigures) => {
      assert.deepEqual(selected, period)
      assert.deepEqual(figures, vatFigures(boxes))
      assert.ok(Object.isFrozen(figures))
      input.box1_vat_due_sales = 0
      return true
    },
  })
  assert.equal(result.status, 'submitted')
  assert.equal(result.receipt.formBundleNumber, '000000000012')
  assert.equal(result.receipt.receiptId, 'id')
  assert.equal(result.receipt.correlationId, 'test-correlation')
  assert.ok(!JSON.stringify(result).includes('private'))
  assert.equal(deviceReads, 4)
  assert.equal(paths.length, 6)
})

test('invalid test VRN, rejected headers, wrong state and insufficient scope stop before obligations', async () => {
  for (const failure of ['vrn', 'headers', 'state', 'declined', 'scope', 'redirect']) {
    const { options, paths } = intercept((path, init) => {
      if (failure === 'headers' && path.includes('validate')) return Response.json({ code: 'INVALID_HEADERS' })
      if (failure === 'scope' && String(init.body).includes('authorization_code')) {
        return Response.json({ token_type: 'bearer', access_token: 'test', scope: 'read:vat' })
      }
      return undefined
    })
    if (failure === 'vrn') options.testVrn = '123/45678'
    options.authorise = async url => {
      const result = await demoOptions().authorise(url)
      if (failure === 'state') result.searchParams.set('state', 'wrong')
      if (failure === 'declined') result.searchParams.set('error', 'access_denied')
      if (failure === 'redirect') result.hostname = 'example.org'
      return result
    }
    await assert.rejects(runVatSandbox(options, boxes, accept))
    assert.ok(!paths.some(path => path.includes('/vat/')))
    if (failure === 'vrn') assert.equal(paths.length, 0)
  }
})

test('no declaration, empty list or changed obligation never dispatches a return', async () => {
  for (const mode of ['decline', 'cancel', 'empty', 'changed']) {
    let reads = 0
    const { options, paths } = intercept(path => {
      if (!path.includes('/obligations')) return undefined
      reads++
      return Response.json({ obligations: mode === 'empty' ? [] : [
        { ...open, periodKey: reads === 1 ? '#001' : '#002' },
      ] })
    })
    const result = runVatSandbox(options, boxes, {
      choose: async () => mode === 'cancel' ? undefined : 0,
      confirm: async () => mode !== 'decline',
    })
    if (mode === 'changed') await assert.rejects(result, /period changed/)
    else assert.equal((await result).status, mode === 'empty' ? 'no_periods' : 'cancelled')
    assert.ok(!paths.some(path => path.endsWith('/returns')))
  }
})

test('no retry or false success on duplicates, timeouts, redirects or broken receipts', async () => {
  for (const status of [0, 201, 302, 403, 500]) {
    const { options, paths } = intercept(path => {
      if (!path.endsWith('/returns')) return undefined
      if (!status) throw new Error('sensitive data')
      return Response.json({ code: 'DUPLICATE_SUBMISSION', message: 'sensitive data' }, { status })
    })
    await assert.rejects(runVatSandbox(options, boxes, accept), (error: Error) => {
      assert.match(error.message, status === 403 ? /DUPLICATE_SUBMISSION/ : status === 201 ? /incomplete receipt/ : /outcome unknown/)
      assert.doesNotMatch(error.message, /sensitive data/)
      return true
    })
    assert.equal(paths.filter(path => path.endsWith('/returns')).length, 1)
  }
})

test('desktop timezone supports both signs, UTC and fractional offsets', () => {
  assert.equal(timezone(0), 'UTC+00:00')
  assert.equal(timezone(-345), 'UTC+05:45')
  assert.equal(timezone(210), 'UTC-03:30')
})

test('encode desktop header values and reject missing or non-pixel display settings', () => {
  const device = { id: 'fixture', version: 'test', family: 'Test OS', osVersion: '1', osUser: 'test&user+2' }
  const screen = { width: 1280, height: 720, scale: 1.25, depth: 24 }
  const settings = {
    manufacturer: 'A & B', model: 'Device,2', screens: [screen, screen], window: { width: 800, height: 600 },
  }
  const headers = describeDesktop(JSON.stringify(settings), device)
  assert.equal(headers['Gov-Client-User-IDs'], 'os=test%26user%2B2')
  assert.equal(headers['Gov-Client-User-Agent'],
    'os-family=Test%20OS&os-version=1&device-manufacturer=A%20%26%20B&device-model=Device%2C2')
  assert.equal(headers['Gov-Client-Screens'].split(',').length, 2)
  assert.equal(headers['Gov-Client-Window-Size'], 'width=800&height=600')
  assert.throws(() => describeDesktop('broken', device), /must contain JSON/)
  assert.throws(() => describeDesktop(JSON.stringify({ ...settings, screens: [] }), device))
  assert.throws(() => describeDesktop(JSON.stringify({ ...settings, window: { width: 0, height: 20 } }), device))
})

test('read back all nine boxes after a lost receipt without treating a match as proof of a new submission', async () => {
  for (const matches of [true, false]) {
    const { options, paths } = intercept((path, init) => {
      if (path.endsWith('/returns')) throw new Error('timeout')
      if (path.endsWith('/returns/%23001')) {
        assert.equal(init.body, undefined)
        return Response.json({ periodKey: '#001', ...vatFigures(boxes), totalAcquisitionsExVAT: matches ? 0 : 7 })
      }
      return undefined
    })
    await assert.rejects(runVatSandbox(options, boxes, accept), matches ? /matching figures/ : /different figures/)
    assert.equal(paths.filter(path => path.endsWith('/returns')).length, 1)
    assert.equal(paths.at(-1), '/organisations/vat/000000000/returns/%23001')
  }
})

test('loopback callback only accepts a started grant with the matching state', async () => {
  const login = new URL('https://example.invalid/oauth/authorize?state=test-state')
  let ready!: (link: string) => void
  const link = new Promise<string>(resolve => { ready = resolve })
  const result = authorise(login, ready, 0)
  const start = new URL(await Promise.race([link, result]))
  const local = (path: string) => new Promise<number | undefined>((resolve, reject) => {
    get({ host: '127.0.0.1', port: start.port, path, headers: { Host: start.host } }, response => {
      response.resume()
      resolve(response.statusCode)
    }).on('error', reject)
  })
  const endpoint = new URL(callback).pathname
  const before = await local(endpoint + '?state=test-state')
  const first = await local(start.pathname)
  const replay = await local(start.pathname)
  const unrelated = await local(endpoint + '?state=wrong')
  const accepted = await local(endpoint + '?state=test-state&code=demo')
  assert.deepEqual([before, first, replay, unrelated, accepted], [404, 302, 404, 400, 200])
  assert.equal((await result).searchParams.get('code'), 'demo')
})

test('UK summer midnight, missing obligations and a period disappearing after review', async () => {
  assert.equal(ukDate(new Date('2026-06-30T23:00:00Z')), '2026-07-01')
  for (const mode of ['none', 'changed', 'invalid']) {
    let count = 0
    const { options, paths } = intercept(path => {
      if (!path.endsWith('/obligations?status=O') || (mode === 'changed' && !count++)) return
      return Response.json({ code: mode === 'invalid' ? 'VRN_INVALID' : 'NOT_FOUND' }, { status: 404 })
    })
    const result = runVatSandbox(options, boxes, accept)
    if (mode === 'none') assert.equal((await result).status, 'no_periods')
    else await assert.rejects(result, mode === 'changed' ? /period changed/ : /VRN_INVALID/)
    assert.ok(!paths.some(path => path.endsWith('/returns')))
  }
})

test('standalone header validation blocks warnings, missing data and unknown results before authorisation', async () => {
  const issue = { code: 'MISSING_HEADER', headers: ['Gov-Client-Multi-Factor'], message: 'private' }
  for (const body of [
    { code: 'VALID_HEADERS', warnings: [issue] }, { code: 'INVALID_HEADERS', errors: [issue] },
    { code: 'POTENTIALLY_INVALID_HEADERS' }, { code: 'VALID_HEADERS', errors: ['invalid'] },
    { code: 'UNKNOWN' }, { code: 'NO_HEADERS' },
  ]) {
    const { options, paths } = intercept(path => path.endsWith('/validate') ? Response.json(body) : undefined)
    await assert.rejects(checkVatSandbox(options, false), (e: Error) => {
      assert.doesNotMatch(e.message, /private/)
      return true
    })
    assert.equal(paths.length, 2)
  }
  const req = {
    path: '/organisations/vat/000000000/returns', method: 'POST', requestTimestamp: '2026-05-02T18:01:03Z',
    code: 'INVALID_HEADERS', headers: [{ header: 'Gov-Vendor-License-IDs', code: 'MISSING_HEADER', value: 'private' }],
  }
  const { options, paths } = intercept(path => path.includes('validation-feedback')
    ? Response.json({ requests: [req, { ...req, path: '/organisations/vat/111111111/returns' }] }) : undefined)
  assert.match(String(await checkVatSandbox(options, false)), /standalone/)
  const report = JSON.stringify(await checkVatSandbox(options, true))
  assert.match(report, /MISSING_HEADER/)
  assert.doesNotMatch(report, /private|000000000|111111111/)
  assert.equal(paths.length, 5)
})

test('nested duplicate, throttling and an incomplete 201 retain evidence and never retry', async () => {
  for (const status of [400, 429, 201]) {
    const { options, paths } = intercept(path => {
      if (!path.endsWith('/returns')) return
      const body = status === 201 ? { formBundleNumber: '000000000001', processingDate: 'invalid' }
        : { code: 'BUSINESS_ERROR', errors: [{ code: 'DUPLICATE_SUBMISSION', message: 'private' }] }
      return Response.json(body, { status, headers: { 'Receipt-ID': 'evidence' } })
    })
    await assert.rejects(runVatSandbox(options, boxes, accept), (error: Error) => {
      assert.match(error.message, status === 400 ? /DUPLICATE_SUBMISSION/ : status === 429 ? /unknown/ : /000000000001/)
      assert.match(error.message, /evidence/)
      assert.doesNotMatch(error.message, /private|invalid/)
      return true
    })
    assert.equal(paths.filter(path => path.endsWith('/returns')).length, 1)
    assert.equal(paths.at(-1), '/organisations/vat/000000000/returns/%23001')
  }
})

test('durable attempt excludes simultaneous sends and restarts. Later reconciliation needs only read access', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'vat-proof-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let visible = false
  let id = ''
  const { options, paths } = intercept(path => {
    if (path.endsWith('/returns')) throw new Error('connection lost')
    if (path.endsWith('/returns/%23001')) return visible
      ? Response.json({ periodKey: '#001', ...vatFigures(boxes) }) : Response.json({}, { status: 404 })
    return undefined
  })
  const start = () => runVatSandbox({
    ...options,
    claim: sandboxAttempts(options.testVrn, dir).claimFor('repayment', 'fixture', key => { id = key }),
  }, boxes, accept)
  const attempts = await Promise.allSettled([start(), start()])
  assert.deepEqual(attempts.map(item => item.status), ['rejected', 'rejected'])
  await assert.rejects(start(), /already recorded/)
  assert.equal(paths.filter(path => path.endsWith('/returns')).length, 1)
  const stored = await sandboxAttempts(options.testVrn, dir).load(id)
  await assert.rejects(sandboxAttempts('111111111', dir).load(id))
  assert.equal(JSON.parse(await readFile(join(dir, id + '.result.json'), 'utf8')).status, null)
  visible = true
  options.authorise = async url => {
    assert.equal(url.searchParams.get('scope'), 'read:vat')
    return demoOptions().authorise(url)
  }
  assert.match(await reconcileVatSandbox(options, stored.key, stored.figures), /matching figures/)
  assert.equal(paths.filter(path => path.endsWith('/returns')).length, 1)
})

test('declining either device prompt stops before collection and connection', async () => {
  for (const answers of [['NO'], ['TEST ORGANISATION', 'NO']]) {
    let started = false
    await assert.rejects(confirmDeviceUse(async () => answers.shift()!).then(() => {
      started = true
    }), /Cancelled before connecting/)
    assert.equal(started, false)
  }
  const demo = demoOptions()
  const limited = { ...demo, deviceHeaders: () => ({ 'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT' }) }
  await assert.rejects(checkVatSandbox(limited, false), /INVALID_HEADERS/)
})

test('successful attempt persists a receipt before comparing the stored figures', async () => {
  const sequence: string[] = []
  const { options } = intercept((path, init) => {
    if (path.endsWith('/returns')) {
      sequence.push('post')
      assert.equal(new Headers(init.headers).get('Gov-Test-Scenario'), null)
    }
    if (path.endsWith('/returns/%23001')) {
      sequence.push('view')
      return Response.json({ periodKey: '#001', ...vatFigures(boxes) })
    }
    return undefined
  })
  options.claim = async () => {
    sequence.push('claim')
    return async result => {
      assert.equal(result.receipt?.formBundleNumber, '000000000000')
      sequence.push('receipt')
    }
  }
  const result = await runVatSandbox(options, boxes, accept)
  assert.equal(result.status, 'submitted')
  assert.match(result.comparison!, /matching figures/)
  assert.deepEqual(sequence, ['claim', 'post', 'receipt', 'view'])
})
