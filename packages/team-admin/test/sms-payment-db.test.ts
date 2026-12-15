import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { purchaseSmsNumber, requireSmsAcquisitionApproval } from '../src/sms-number-acquisition.js'
import type { SmsNumberPayment } from '../src/sms-domain.js'

if (!process.env.DATABASE_URL) throw new Error('SMS payment tests require DATABASE_URL')

test('unpaid exact acquisition survives reload, paid expired terms dispatch once under concurrent continuation',
  async () => withSmsNumber(async (f) => {
    const input = { applicationId: f.number.applicationId, number: '+447700900124', name: 'Paid mobile',
      description: '', quoteId: 'quote-paid', addressId: null, idempotencyKey: randomUUID() }
    const payment: SmsNumberPayment = { resource_id: '', phone_number: input.number,
      state: 'payment_required', acquisition_authorized: false, checkout_url: 'https://checkout.stripe.com/c/pay' }
    let quoted = 0, acquired = 0, attached = 0, cancelled = 0, paidInventories = 0
    let winnerAttached!: () => void
    const attachment = new Promise<void>((resolve) => { winnerAttached = resolve })
    f.deps.noBundleRequired = async () => true
    f.actor.billing = async () => ({ authority: { quote: async () => [], verify: async () => {
      quoted++
      return payment.paymentQuote = { id: input.quoteId, organizationId: f.organizationId, country: 'GB', numberType: 'mobile',
        direction: 'monthly', amount: '1', currency: 'USD', expiresAt: new Date(Date.now() + 60000).toISOString(),
        carrier: null, mcc: null, mnc: null, rateBasis: 'monthly_mobile' }
    } }, beginNumber: async (resourceId, quoteId, phoneNumber) => {
      assert.equal(quoteId, input.quoteId); assert.equal(phoneNumber, input.number)
      payment.resource_id = resourceId
      return payment
    }, numberStatus: async () => payment })
    f.deps.attachNumberBilling = async (binding) => {
      attached++; assert.equal(binding.resourceId, payment.resource_id); winnerAttached()
    }
    f.deps.endNumberBilling = async () => { cancelled++ }
    f.deps.provider.fetchImpl = async (url, init) => {
      if (new URL(String(url)).pathname.endsWith('/Regulations')) {
        return Response.json({ results: [], meta: { next_page_url: null } })
      }
      if (init?.method === 'POST') {
        acquired++
        return new Response(JSON.stringify({ sid: 'PN' + 'a'.repeat(32), account_sid: f.number.accountSid,
          phone_number: input.number }))
      }
      if (payment.state === 'paid' && ++paidInventories === 2) {
        await attachment
        return Response.json({ available_phone_numbers: [] })
      }
      return new Response(JSON.stringify({ available_phone_numbers: [{ phone_number: input.number,
        iso_country: 'GB', capabilities: { sms: true }, address_requirements: 'none' }] }))
    }
    const awaiting = await purchaseSmsNumber(f.deps, f.actor, input)
    assert.equal(awaiting.state, 'awaiting_payment'); assert.equal(acquired, 0)
    assert.equal((await purchaseSmsNumber(f.deps, f.actor, input)).state, 'awaiting_payment')
    const accepted = payment.paymentQuote!
    for (const mutation of [{ amount: '9' }, { currency: 'EUR' }, { numberType: 'local' as const }, { country: 'CZ' }]) {
      payment.paymentQuote = { ...accepted, ...mutation }
      await assert.rejects(purchaseSmsNumber(f.deps, f.actor, input), { code: 'PAYMENT_SCOPE_CHANGED' })
      assert.equal(acquired, 0)
    }
    payment.paymentQuote = { ...accepted, expiresAt: '2000-01-01T00:00:00.000Z' }
    payment.state = 'paid'; payment.acquisition_authorized = true; payment.checkout_url = null
    await assert.rejects(purchaseSmsNumber({ ...f.deps, provider: { ...f.deps.provider,
      config: { ...f.deps.provider.config, accountSid: 'AC' + '0'.repeat(32) } } }, f.actor, input),
    { code: 'PAYMENT_SCOPE_CHANGED' })
    await Promise.all([purchaseSmsNumber(f.deps, f.actor, input), purchaseSmsNumber(f.deps, f.actor, input)])
    assert.equal(acquired, 1); assert.equal(attached, 1); assert.equal(quoted, 1); assert.equal(cancelled, 0)
    assert.notEqual((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: awaiting.id! } })).status, 'unacquired')
    await purchaseSmsNumber(f.deps, f.actor, input)
    assert.equal(acquired, 1)
    await assert.rejects(purchaseSmsNumber(f.deps, f.actor, { ...input, number: '+447700900125' }),
      { code: 'OPERATION_KEY_REUSED' })
    await f.prisma.smsOperation.update({ where: { id: payment.resource_id }, data: { state: 'awaiting_payment' } })
    // A pre-upgrade operation carries the original request but no acceptedPrice snapshot.
    await f.prisma.smsOperation.update({ where: { id: payment.resource_id }, data: { input } })
    f.deps.provider.fetchImpl = async () => assert.fail('An already active rental cannot change provider configuration')
    payment.state = 'active'
    assert.equal((await purchaseSmsNumber(f.deps, f.actor, input)).state, 'uncertain')
    assert.equal(acquired, 1); assert.equal(cancelled, 0)
  }))

test('a listed number is bought although every inventory read samples different numbers', async () =>
  withSmsNumber(async (f) => {
    const input = { applicationId: f.number.applicationId, number: '+447366321981', name: 'Listed mobile',
      description: '', quoteId: 'quote-sampled', addressId: null, idempotencyKey: randomUUID() }
    const payment: SmsNumberPayment = { resource_id: '', phone_number: input.number,
      state: 'payment_required', acquisition_authorized: false, checkout_url: 'https://checkout.stripe.com/c/pay' }
    f.deps.noBundleRequired = async () => true
    f.actor.billing = async () => ({ authority: { quote: async () => [], verify: async () => (payment.paymentQuote = {
      id: input.quoteId, organizationId: f.organizationId, country: 'GB', numberType: 'mobile',
      direction: 'monthly', amount: '1', currency: 'GBP', expiresAt: new Date(Date.now() + 60000).toISOString(),
      carrier: null, mcc: null, mnc: null, rateBasis: 'monthly_mobile' }) }, beginNumber: async (resourceId) => {
      payment.resource_id = resourceId
      return payment
    }, numberStatus: async () => payment })
    let sample = 0
    const asked: string[] = []
    // As the provider does: an unfiltered read is a fresh random sample, so the chosen number is never in it;
    // only asking for that number finds it.
    f.deps.provider.fetchImpl = async (url) => {
      if (new URL(String(url)).pathname.endsWith('/Regulations')) {
        return Response.json({ results: [], meta: { next_page_url: null } })
      }
      const query = new URL(String(url)).searchParams
      asked.push(query.get('Contains') ?? '')
      const numbers = query.get('Contains') === input.number ? [input.number]
        : Array.from({ length: 30 }, (_, index) => `+4473${String(++sample * 100 + index).padStart(8, '0')}`)
      return Response.json({ available_phone_numbers: numbers.map((phone) => ({ phone_number: phone,
        iso_country: 'GB', capabilities: { sms: true }, address_requirements: 'none' })) })
    }
    const result = await purchaseSmsNumber(f.deps, f.actor, input)
    assert.equal(result.state, 'awaiting_payment')
    assert.equal(result.checkoutUrl, 'https://checkout.stripe.com/c/pay')
    assert.deepEqual(asked, [input.number], 'The chosen number is asked for exactly')
  }))

test('new regulation invalidates a mobile exemption and a national application cannot borrow it', async () =>
  withSmsNumber(async (f) => {
    f.deps.noBundleRequired = async () => true
    f.deps.provider.fetchImpl = async () => Response.json({ results: [{ sid: 'RN' + 'a'.repeat(32),
      iso_country: 'GB', number_type: 'mobile', end_user_type: 'business', requirements: {} }],
      meta: { next_page_url: null } })
    await assert.rejects(requireSmsAcquisitionApproval(f.deps, f.actor, f.number.applicationId,
      { recheckExemption: true }),
      { code: 'APPROVAL_REQUIRED' })
    await f.prisma.smsApplication.update({ where: { id: f.number.applicationId }, data: { numberType: 'national' } })
    f.deps.provider.fetchImpl = async () => assert.fail('National exemption cannot issue provider requests')
    await assert.rejects(requireSmsAcquisitionApproval(f.deps, f.actor, f.number.applicationId,
      { recheckExemption: true }),
      { code: 'APPROVAL_REQUIRED' })
  }))

test('approved Czech national voice-only purchase keeps calls paused and buys the exact paid offer once', async () =>
  withSmsNumber(async (f) => {
    const bundleSid = 'BU' + 'c'.repeat(32), regulationSid = 'RN' + 'd'.repeat(32)
    const application = await f.prisma.smsApplication.update({ where: { id: f.number.applicationId },
      data: { country: 'CZ', numberType: 'national', bundleSid, regulationSid } })
    const input = { applicationId: application.id, number: '+420910000123', quoteId: 'national-quote',
      idempotencyKey: randomUUID(), name: 'Sales', description: '', addressId: null, requireVoice: true, requireSms: false }
    const quote = { id: input.quoteId, numberType: 'national' as const, country: 'CZ', organizationId: f.organizationId,
      amount: '3.21', currency: 'EUR', direction: 'monthly' as const, rateBasis: 'monthly_number' as const,
      carrier: null, mcc: null, mnc: null, expiresAt: new Date(Date.now() + 300000).toISOString() }
    const payment = (id: string): SmsNumberPayment => ({ resource_id: id, phone_number: input.number,
      acquisition_authorized: true, state: 'paid', paymentQuote: quote, checkout_url: null })
    f.actor.billing = async () => ({ authority: { quote: async () => [quote], verify: async req => {
      assert.equal(req.numberType, 'national'); return quote
    } }, beginNumber: async id => payment(id), numberStatus: async id => payment(id) })
    let bought = 0
    f.deps.provider.fetchImpl = async (url, init) => {
      const { pathname, searchParams } = new URL(String(url))
      if (pathname.endsWith('/Bundles/' + bundleSid)) return Response.json({ sid: bundleSid, regulation_sid: regulationSid,
        status: 'twilio-approved', account_sid: f.number.accountSid, valid_until: null })
      if (pathname.endsWith('/Countries/CZ')) return Response.json({ iso_country: 'CZ', phone_number_prices:
        [{ number_type: 'local', current_price: '1' }, { number_type: 'national', current_price: '2' }] })
      if (pathname.endsWith('/CZ/Local.json')) {
        assert.equal(searchParams.get('Contains'), input.number)
        assert.equal(searchParams.get('VoiceEnabled'), 'true')
        assert.equal(searchParams.has('SmsEnabled'), false)
        return Response.json({ available_phone_numbers: [{ phone_number: input.number, iso_country: 'CZ',
          capabilities: { voice: true, sms: false }, address_requirements: 'none' }] })
      }
      assert.ok(pathname.endsWith('/IncomingPhoneNumbers.json') && init?.method === 'POST', pathname)
      assert.equal(new URLSearchParams(String(init.body)).has('SmsUrl'), false)
      bought++
      return Response.json({ sid: 'PN' + 'e'.repeat(32), phone_number: input.number, account_sid: f.number.accountSid })
    }
    f.deps.attachNumberBilling = async ({ terms }) => assert.deepEqual(terms, { quoteId: input.quoteId,
      country: 'CZ', phoneNumber: input.number, numberType: 'national', amount: '3.21', currency: 'EUR' })
    const first = await purchaseSmsNumber(f.deps, f.actor, input)
    assert.equal(first.state, 'awaiting_payment')
    assert.equal((await purchaseSmsNumber(f.deps, f.actor, input)).state, 'succeeded')
    const row = await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: first.id! } })
    assert.deepEqual([row.voiceCapable, row.smsCapable, row.voiceAllowed], [true, false, false])
    assert.equal((await purchaseSmsNumber(f.deps, f.actor, input)).state, 'succeeded')
    assert.equal(bought, 1)
  }))
