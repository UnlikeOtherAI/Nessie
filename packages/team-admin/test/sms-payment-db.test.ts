import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { purchaseSmsNumber } from '../src/sms-number-acquisition.js'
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
      return { id: input.quoteId, organizationId: f.organizationId, country: 'GB', numberType: 'mobile',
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
    f.deps.provider.fetchImpl = async (_url, init) => {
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
    payment.state = 'paid'; payment.acquisition_authorized = true; payment.checkout_url = null
    await Promise.all([purchaseSmsNumber(f.deps, f.actor, input), purchaseSmsNumber(f.deps, f.actor, input)])
    assert.equal(acquired, 1); assert.equal(attached, 1); assert.equal(quoted, 1); assert.equal(cancelled, 0)
    assert.notEqual((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: awaiting.id! } })).status, 'unacquired')
    await purchaseSmsNumber(f.deps, f.actor, input)
    assert.equal(acquired, 1)
    await assert.rejects(purchaseSmsNumber(f.deps, f.actor, { ...input, number: '+447700900125' }),
      { code: 'OPERATION_KEY_REUSED' })
    await f.prisma.smsOperation.update({ where: { id: payment.resource_id }, data: { state: 'awaiting_payment' } })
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
    f.actor.billing = async () => ({ authority: { quote: async () => [], verify: async () => ({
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
