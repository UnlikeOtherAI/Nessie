import test from 'node:test'
import { captureSmsReceipt } from '../src/sms-receipt-intake.js'
import { verifyDeliveryReceipts } from './sms-delivery-receipt-fixture.js'

if (!process.env.DATABASE_URL) throw new Error('SMS service tests require DATABASE_URL; refusing silent skip')

test('Twilio statuses stamp a sent reply delivered, then read, and never move it back', { timeout: 30000 },
  () => verifyDeliveryReceipts((deps, sendKey, fields) => captureSmsReceipt(deps.prisma, {
    kind: 'delivery', accountSid: deps.provider.config.accountSid, sendKey, fields,
  })))
