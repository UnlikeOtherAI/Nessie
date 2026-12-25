import assert from 'node:assert/strict'
import test from 'node:test'
import type { MeResponse } from './contract'
import { answer, meOf, room } from './core-fixtures'
import { topOf } from './navigation/reducer'
import { stage } from './service-fixtures'
import { ACCESS_MS, AccessWatch, type AccessNotice } from './services/access'
import { RequiredApps } from './services/required-apps'

const ACCESS = '/api/v1/billing-platform/billing/access'
const PENDING = '/api/v1/integrations/mandatory-actions'
const APP = '7a0d3c1e-0c52-4b43-8a3e-2f0a5f1f9f10'

const fromUoa = (): MeResponse => meOf({
  extra: { auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false } } as Partial<MeResponse>,
})
const access = (allowed: boolean, at = '2026-12-24T00:00:00.000Z') => answer({
  schema_version: 1, generated_at: at, can_manage_billing: false,
  access: { allowed, status: allowed ? 'paid' : 'payment_required', deadline: null },
  consumables: { available: allowed },
})

/** The watch, with the storage of a device behind it. `kept` is what that holds. */
const watching = (set: Awaited<ReturnType<typeof stage>>, appStore = false, kept = new Map<string, string>()) => {
  const watch = new AccessWatch({
    front: set.front, report: set.report, appStore,
    storage: {
      getItem: key => Promise.resolve(kept.get(key) ?? null),
      setItem: (key, value) => { kept.set(key, value); return Promise.resolve() },
      removeItem: key => { kept.delete(key); return Promise.resolve() },
    },
  })
  watch.attach(set)
  const reminder = (): AccessNotice | null => {
    const { billingReminder } = set.chrome.getState()
    return billingReminder ? JSON.parse(billingReminder) as AccessNotice : null
  }
  /** What the billing page is told while access is held. */
  const hold = (): string => set.chrome.getState().billingHold
  return { watch, kept, reminder, hold }
}

test('only the word of UOA holds access, and a check that fails changes nothing', async () => {
  const set = await stage({ me: fromUoa() })
  const { answers, context, messages, pass, rest } = set
  const { watch, reminder, hold } = watching(set)
  let heard = 0
  watch.changes(() => { heard += 1 })
  answers[ACCESS] = () => answer({ code: 'UNAVAILABLE' }, 503)
  const stop = watch.service.start(context)
  await rest()
  assert.equal(watch.held(), null)
  answers[ACCESS] = () => access(false)
  await pass(ACCESS_MS)
  const held = watch.held()
  assert.ok(held)
  assert.deepEqual(JSON.parse(held), {
    title: 'pausedTitle', body: ['memberPausedBody'], action: null, deadline: null, dismissible: false, covers: [],
  })
  // The page says it, and so does the billing page a manager may still open. Alerts does not repeat it.
  assert.equal(reminder(), null)
  assert.equal(hold(), held)
  // The same answer at a later time draws nothing again.
  answers[ACCESS] = () => access(false, '2026-12-24T00:00:30.000Z')
  await pass(ACCESS_MS)
  answers[ACCESS] = () => answer({ access: {} })
  await pass(ACCESS_MS)
  assert.deepEqual([watch.held(), heard], [held, 1])
  answers[ACCESS] = () => access(true)
  watch.again()
  await rest()
  assert.deepEqual([watch.held(), heard, messages().length], [null, 2, 2])
  assert.equal(hold(), '')
  stop()
})

test('a hold ends with its session, and an account without UOA has none', async () => {
  const uoa = await stage({ me: fromUoa() })
  const { watch } = watching(uoa)
  uoa.answers[ACCESS] = () => access(false)
  const stop = watch.service.start(uoa.context)
  await uoa.rest()
  assert.ok(watch.held())
  stop()
  assert.deepEqual([watch.held(), uoa.listening()], [null, 0])

  const local = await stage()
  watching(local).watch.service.start(local.context)
  await local.rest()
  assert.deepEqual(local.sent, [])
})

const DEADLINE = '2027-01-02T09:30:00.000Z'
type Case = { status: string; manager?: boolean; credits?: boolean; reason?: string; allowed?: boolean }
const billing = ({ status, manager = true, credits = true, reason, allowed = true }: Case) => answer({
  schema_version: 1, generated_at: DEADLINE, can_manage_billing: manager,
  subject: { product: 'nessie', organisation_id: 'org', team_id: null, user_id: 'sub', added_later: true },
  access: { allowed, status, deadline: ['transition', 'renewal_grace'].includes(status) ? DEADLINE : null },
  consumables: { available: credits }, ...(reason ? { manager_reason: reason } : {}),
})

test('Alerts reminds of a trial, a payment and empty credits, and Apple is told of no payment', async () => {
  const cases: Array<[Case, boolean, Partial<AccessNotice> | null]> = [
    [{ status: 'paid' }, false, null],
    [{ status: 'transition', manager: false }, false, null],
    [{ status: 'transition' }, false, {
      title: 'trialTitle', body: ['trialBody'], action: 'setUpBilling',
      deadline: DEADLINE, dismissible: true, covers: [],
    }],
    [{ status: 'transition' }, true, { title: 'trialTitle', body: ['appStore'], action: 'viewBilling' }],
    [{ status: 'renewal_grace', reason: 'card_expired', credits: false }, false, {
      title: 'cardExpiredTitle', body: ['cardExpiredBody', 'creditsAlso'], action: 'updatePayment', dismissible: false,
      covers: ['credits_exhausted', 'card_expired'],
    }],
    // These words say nothing of the credits, so their own alert stays in the list.
    [{ status: 'renewal_grace', reason: 'card_expired', credits: false }, true, {
      body: ['appStore'], action: 'viewBilling', covers: ['card_expired'],
    }],
    [{ status: 'renewal_grace', manager: false }, true, {
      title: 'memberDeadlineTitle', body: ['memberDeadlineBody'], action: null, dismissible: true,
    }],
    [{ status: 'paid', credits: false }, true, {
      title: 'creditsTitle', body: ['appStore'], action: 'viewBilling', covers: ['credits_exhausted'],
    }],
    [{ status: 'something_new', reason: 'something_new' }, false, null],
  ]
  for (const [state, appStore, expected] of cases) {
    const set = await stage({ me: fromUoa() })
    const { watch, reminder } = watching(set, appStore)
    set.answers[ACCESS] = () => billing(state)
    const stop = watch.service.start(set.context)
    await set.rest()
    const said = reminder()
    assert.equal(said === null, expected === null, JSON.stringify(state))
    if (said) assert.deepEqual({ ...said, ...expected }, said, JSON.stringify(state))
    assert.equal(watch.held(), null)
    stop()
    assert.equal(reminder(), null)
  }
})

test('a closed reminder stays away until its news change, and leaves with its person', async () => {
  const set = await stage({ me: fromUoa() })
  const { watch, kept, reminder } = watching(set)
  const now = async (state: Case) => {
    set.answers[ACCESS] = () => billing(state)
    await set.pass(ACCESS_MS)
    return reminder()?.title ?? null
  }
  set.answers[ACCESS] = () => billing({ status: 'paid', credits: false })
  const stop = watch.service.start(set.context)
  await set.rest()
  watch.dismiss()
  assert.equal(reminder(), null)
  assert.equal(await now({ status: 'paid', credits: false }), null)
  stop()
  // The next start knows it too.
  const again = watching(set, false, kept)
  again.watch.service.start(set.context)
  await set.rest()
  assert.equal(reminder(), null)
  // Credits came back and ran out again.
  assert.equal(await now({ status: 'paid' }), null)
  assert.equal(kept.size, 0)
  assert.equal(await now({ status: 'paid', credits: false }), 'creditsTitle')
  // One with a date returns the next day, and a payment its reader can make never goes.
  assert.equal(await now({ status: 'transition' }), 'trialTitle')
  again.watch.dismiss()
  assert.equal(reminder(), null)
  await set.pass(24 * 60 * 60_000)
  assert.equal(reminder()?.title, 'trialTitle')
  assert.equal(await now({ status: 'renewal_grace' }), 'renewalTitle')
  again.watch.dismiss()
  assert.equal(reminder()?.title, 'renewalTitle')

  assert.equal(await now({ status: 'paid', credits: false }), 'creditsTitle')
  again.watch.dismiss()
  assert.equal(kept.size, 1)
  await again.watch.forget(meOf().user.id)
  assert.equal(kept.size, 0)
})

const required = async (me = meOf()) => {
  const set = await stage({ me })
  const state = () => set.navigation.getView().state
  const hold = { on: false }
  set.answers[PENDING] = () => answer([{ kind: 'connect_app', targetId: APP, title: 'Calendar', sortOrder: 1 }])
  const apps = new RequiredApps({ front: set.front, report: set.report, held: () => hold.on })
  apps.attach(set)
  return { ...set, apps, hold, sheet: () => state().sheet, top: () => topOf(state())?.address }
}

test('a person is asked for the required apps once, and closing the sheet is an answer', async () => {
  const { apps, context, foreground, messages, navigation, rest, sheet } = await required()
  apps.service.start(context)
  await rest()
  const open = sheet()
  assert.equal(open?.address, '/required-apps')
  navigation.closeSheet(open?.key ?? '')
  navigation.open(room(1))
  await foreground(false)
  await foreground(true)
  assert.equal(sheet(), null)
  assert.deepEqual(messages(), [])
})

test('after a visit to one app the sheet asks for the ones that are left', async () => {
  const { answers, apps, context, navigation, rest, sheet, top } = await required()
  apps.service.start(context)
  await rest()
  const connect = `/settings/apps/${APP}`
  navigation.open(connect)
  await rest()
  assert.equal(sheet(), null)
  assert.equal(top(), connect)
  navigation.back()
  await rest()
  assert.equal(sheet()?.address, '/required-apps')

  navigation.open(connect)
  answers[PENDING] = () => answer([])
  navigation.back()
  await rest()
  assert.equal(sheet(), null)
})

test('the sheet waits for another one to close and for access, and a guest is never asked', async () => {
  const { apps, context, hold, navigation, rest, sheet } = await required()
  navigation.open('/account-menu')
  hold.on = true
  apps.service.start(context)
  await rest()
  assert.equal(sheet()?.address, '/account-menu')
  navigation.closeSheet(sheet()?.key ?? '')
  assert.equal(sheet(), null)
  hold.on = false
  navigation.open(room(1))
  assert.equal(sheet()?.address, '/required-apps')

  const me = meOf()
  const guest = await required({ ...me, context: { ...me.context, standing: 'guest' } })
  guest.apps.service.start(guest.context)
  await guest.rest()
  assert.deepEqual([guest.sent, guest.sheet()], [[], null])
})
