import test from 'node:test'
import { proveNotificationIntents } from './helpers/notification-intent-cohort.js'

test('native original notification intents with actual explicit local sessions and families',
  { timeout: 180_000 }, (t) => proveNotificationIntents(t, 'local'))
