import test from 'node:test'
import { proveNotificationIntents } from './helpers/notification-intent-cohort.js'

test('native original notification intents with real UOA lineage and controlled UOA I/O',
  { timeout: 180_000 }, (t) => proveNotificationIntents(t, 'uoa'))
