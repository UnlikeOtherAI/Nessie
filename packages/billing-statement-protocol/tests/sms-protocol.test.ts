import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';

import { billingSmsFinalQuoteV1JsonSchema, billingSmsReserveRequestV1JsonSchema,
  billingSmsNumberV1JsonSchema } from '../src/sms-schema.js';

const ajv = new Ajv({ strict: true });
addFormats(ajv);
const quote = {
  id: 'quote-synthetic', amount: '0.00000000000115', currency: 'USD',
  expires_at: '2026-10-08T12:05:00.000Z',
  rate_basis: 'maximum_mobile_carrier',
  scope: { organisation_id: 'org-synthetic', country: 'CZ', number_type: 'mobile',
    direction: 'outbound', destination: '+420777000000', carrier: null, mcc: null, mnc: null },
};

describe('SMS commercial protocol', () => {
  it('preserves tiny exact final customer prices and rejects private pricing fields', () => {
    const validate = ajv.compile(billingSmsFinalQuoteV1JsonSchema);
    expect(validate(quote)).toBe(true);
    expect(validate({ ...quote, provider_cost: '0.1' })).toBe(false);
    expect(validate({ ...quote, amount: 0.01 })).toBe(false);
    expect(validate({ ...quote, scope: { ...quote.scope, markup_bps: 1500 } })).toBe(false);
  });

  it('requires exact physical dispatch and allocation identity before reserving', () => {
    const validate = ajv.compile(billingSmsReserveRequestV1JsonSchema);
    const request = { product: 'nessie', organisation_id: 'org-synthetic', team_id: 'team-synthetic',
      user_id: 'user-synthetic', dispatch_id: 'dispatch-synthetic', request_fingerprint: 'a'.repeat(64),
      number_id: 'number-synthetic', allocation_id: 'allocation-synthetic',
      account_sid: `AC${'a'.repeat(32)}`, from: '+420777000001', to: '+420777000000',
      quote_id: quote.id, max_segments: 2, grant_id: null, delegate_id: null };
    expect(validate(request)).toBe(true);
    expect(validate({ ...request, max_segments: 0 })).toBe(false);
    expect(validate({ ...request, allocation_id: '' })).toBe(false);
    expect(validate({ ...request, raw_cost_bound: '1' })).toBe(false);
  });

  it('keeps monthly payment and provider acquisition as separate proven states', () => {
    const validate = ajv.compile(billingSmsNumberV1JsonSchema);
    expect(validate({ resource_id: 'resource-synthetic', organisation_id: 'org-synthetic',
      phone_number: '+420777000001', state: 'payment_pending', quote,
      acquisition_authorized: false, checkout_url: null, disabled_reason: null })).toBe(true);
    expect(validate({ resource_id: 'resource-synthetic', organisation_id: 'org-synthetic',
      phone_number: '+420777000001', state: 'paid', quote,
      acquisition_authorized: true, checkout_url: null, disabled_reason: null,
      stripe_subscription_id: 'sub_private' })).toBe(false);
  });
});
