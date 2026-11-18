import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiAppDefinitionSchema } from '@nessie/api-apps'

import { googleAds } from '../../api-apps/src/definitions/google-ads.js'
import { twilio } from '../../api-apps/src/definitions/twilio.js'
import { whatsappBusiness } from '../../api-apps/src/definitions/whatsapp-business.js'
import { apiDefinition } from './definitions.js'

/**
 * One-time proof for moving Twilio, WhatsApp Business and Google Ads from
 * TypeScript modules to manifest files: each parsed file equals what its
 * module produced. Removed together with the modules once it has passed.
 */
test('the three new API app files parse to exactly what their TypeScript modules produced', () => {
  for (const module of [twilio, whatsappBusiness, googleAds]) {
    const parsed = ApiAppDefinitionSchema.parse(module)
    assert.deepStrictEqual(apiDefinition(parsed.slug), parsed, parsed.slug)
  }
})
