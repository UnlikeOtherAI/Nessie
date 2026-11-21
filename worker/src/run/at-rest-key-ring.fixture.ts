import { randomBytes } from 'node:crypto'

// All mock workers in this process share a root, including a worker taking over a fixture run.
export const fixtureAtRestKeyRing = {
  activeVersion: 'worker-fixture',
  keys: { 'worker-fixture': randomBytes(32).toString('hex') },
}
