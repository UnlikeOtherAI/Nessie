import assert from 'node:assert/strict'
import test from 'node:test'
import { accountOf, FakeSessionModule, faults, meOf, settled, signedIn } from './core-fixtures'
import { PeopleHere, PEOPLE_KEY } from './services/people'
import { SessionStore } from './session/store'

const OTHER = 'b'.repeat(16)

/** A device where these people signed in before, and what was taken away from it since. */
const setUp = (known: string[] = []) => {
  const module = new FakeSessionModule()
  const { report, messages } = faults()
  const store = new SessionStore(module, report)
  const kept = new Map<string, string>(known.length ? [[PEOPLE_KEY, JSON.stringify(known)]] : [])
  const gone: string[] = []
  let refuses = false
  const people = new PeopleHere({
    storage: {
      getItem: key => Promise.resolve(kept.get(key) ?? null),
      setItem: (key, value) => { kept.set(key, value); return Promise.resolve() },
      removeItem: key => { kept.delete(key); return Promise.resolve() },
    },
    forget: userId => {
      if (refuses) return Promise.reject(new Error('The disk said no.'))
      gone.push(userId)
      return Promise.resolve()
    },
    forgetShared: () => { gone.push('the phone itself'); return Promise.resolve() },
    silence: () => { gone.push('notifications'); return Promise.resolve() },
    report,
  })
  people.attach({ store })
  const rest = async () => { for (let turn = 0; turn < 6; turn += 1) await settled() }
  return {
    gone, messages, module, people, rest, store,
    here: () => JSON.parse(kept.get(PEOPLE_KEY) ?? '[]') as string[],
    refuse: (now: boolean) => { refuses = now },
  }
}

const ada = signedIn({ me: meOf({ user: 'ada' }) })
const bea = signedIn({ slot: OTHER, generation: 'g2', me: meOf({ user: 'bea' }) })

test('signing one account out leaves the other alone', async () => {
  const { gone, here, module, people, rest, store } = setUp()
  module.signedInHere = [accountOf(null, 'ada'), accountOf(OTHER, 'bea')]
  module.prepare('restore', bea, ada, bea)
  await store.restore()
  await rest()
  await store.restore(null)
  await rest()
  assert.deepEqual(here(), ['ada', 'bea'])
  const ended = store.signOut(null)
  people.left('ada')
  await ended
  await rest()
  assert.deepEqual(gone, ['ada'])
  assert.deepEqual(here(), ['bea'])
})

test('with the last person goes what the phone keeps for whoever holds it', async () => {
  const { gone, here, module, people, rest, store } = setUp()
  module.signedInHere = [accountOf(null, 'ada')]
  module.prepare('restore', ada)
  await store.restore()
  const ended = store.signOut(null)
  people.left('ada')
  await ended
  await rest()
  assert.deepEqual(gone, ['ada', 'the phone itself'])
  assert.deepEqual(here(), [])
})

test('a session the server ends for good takes everything of its person along', async () => {
  for (const end of ['refused', 'signed-out'] as const) {
    const { gone, module, rest, store } = setUp()
    module.prepare('restore', ada)
    await store.restore()
    if (end === 'refused') store.refuse('MEMBERSHIP_ENDED')
    else module.emit({ kind: 'signed-out', code: 'SESSION_REVOKED' })
    await rest()
    assert.deepEqual(gone, ['notifications', 'ada', 'the phone itself'], end)
  }
})

test('a phone nobody signed in on is left as it is', async () => {
  const { gone, module, rest, store } = setUp()
  module.prepare('restore', { kind: 'signed-out' })
  await store.restore()
  await rest()
  assert.deepEqual(gone, [])
})

test('a renewal, another team and a server that is away take nothing', async () => {
  const { gone, module, rest, store } = setUp()
  module.prepare('restore', ada, signedIn({ generation: 'g2', me: meOf({ user: 'ada', team: 'team-2' }) }),
    { kind: 'unavailable', status: null })
  await store.restore()
  await store.restore()
  await store.restore()
  await rest()
  assert.deepEqual(gone, [])
})

test('an account that ended while the app was closed is found at the next start', async () => {
  const { gone, here, module, rest, store } = setUp(['ada', 'bea', 'cy'])
  module.signedInHere = [accountOf(null, 'ada'), accountOf(OTHER, 'bea')]
  module.prepare('restore', ada)
  await store.restore()
  await rest()
  assert.deepEqual(gone, ['cy'])
  assert.deepEqual(here(), ['ada', 'bea'])
})

test('the last account refused at the start leaves, and the others stay', async () => {
  const { gone, here, module, rest, store } = setUp(['ada', 'bea'])
  module.signedInHere = [accountOf(null, 'ada'), accountOf(OTHER, 'bea')]
  module.prepare('restore', { kind: 'refused', code: 'ACCOUNT_DISABLED' })
  await store.restore()
  await rest()
  assert.deepEqual(gone, ['notifications', 'ada'])
  assert.deepEqual(here(), ['bea'])
})

test('without the list of accounts nobody has left, and what failed is tried again', async () => {
  const { gone, here, messages, module, refuse, rest, store } = setUp(['ada', 'cy'])
  const accounts = module.accounts.bind(module)
  module.accounts = () => Promise.reject(new Error('ACCOUNTS_UNAVAILABLE'))
  module.prepare('restore', ada, bea, ada)
  await store.restore()
  await rest()
  assert.deepEqual([gone, here()], [[], ['ada', 'cy']])

  module.accounts = accounts
  module.signedInHere = [accountOf(null, 'ada'), accountOf(OTHER, 'bea')]
  refuse(true)
  await store.restore(OTHER)
  await rest()
  assert.deepEqual([gone, here()], [[], ['bea', 'ada', 'cy']])
  assert.ok(messages().includes('The disk said no.'))

  refuse(false)
  await store.restore(null)
  await rest()
  assert.deepEqual([gone, here()], [['cy'], ['ada', 'bea']])
})
