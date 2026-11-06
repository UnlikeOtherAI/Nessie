import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { resolveWhatsAppRuntime } from '../src/whatsapp-runtime.js'

const configured = { NESSIE_WHATSAPP_META_APP_ID: '11111111111', NESSIE_WHATSAPP_META_APP_SECRET: 'synthetic-app-secret',
  NESSIE_WHATSAPP_CONFIGURATION_ID: '22222222222', NESSIE_WHATSAPP_SOLUTION_ID: '33333333333',
  NESSIE_WHATSAPP_PUBLIC_ORIGIN: 'https://api.example.test', TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
  TWILIO_REGION: 'ie1', TWILIO_US1_AUTH_TOKEN: 'synthetic-us1-token', TWILIO_AUTH_TOKEN: 'synthetic-ie1-token' }
const resolve = (env: Record<string, string | undefined>, warnings: string[]) => resolveWhatsAppRuntime({
  prisma: {} as PrismaClient, encryption: 'synthetic-root', env, warn: message => warnings.push(message),
})

test('managed WhatsApp remains disabled without complete one-time provider configuration and explicit approval', () => {
  const warnings: string[] = []
  assert.equal(resolve({}, warnings), null)
  assert.deepEqual(warnings, [], 'an unused optional integration is not an invalid configuration')
  assert.equal(resolve({ ...configured, NESSIE_WHATSAPP_META_APP_SECRET: undefined }, warnings), null)
  const runtime = resolve(configured, warnings)!
  assert.equal(runtime.admitNew, false)
  assert.equal(runtime.signupVerifier.appId, configured.NESSIE_WHATSAPP_META_APP_ID)
  runtime.provider.close()
  const approved = resolve({ ...configured, NESSIE_WHATSAPP_TECH_PROVIDER_APPROVED: 'true' }, warnings)!
  assert.equal(approved.admitNew, true)
  approved.provider.close()
  assert.equal(resolve({ ...configured, TWILIO_US1_AUTH_TOKEN: undefined }, warnings), null,
    'WhatsApp never substitutes IE1 SMS credentials')
})

test('SDK origins are exact HTTPS origins without paths, credentials, queries or fragments', () => {
  for (const origin of ['http://api.example.test', 'https://api.example.test/other', 'https://user@api.example.test',
    'https://api.example.test?next=other', 'https://api.example.test#other']) {
    assert.equal(resolve({ ...configured, NESSIE_WHATSAPP_PUBLIC_ORIGIN: origin }, []), null)
  }
})
