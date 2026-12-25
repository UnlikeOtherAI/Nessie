import assert from 'node:assert/strict'
import test from 'node:test'

import type { AppSummaryRecord } from '@nessie/schemas'

import {
  appCardAction,
  appCardMeta,
  appCardStatus,
  appCardTestId,
  appCategoryLabel,
  appConnectObstacle,
  appDetailHref,
  appIconInitials,
  appKindPill,
  appOpenHref,
  appUnavailableExplanation,
} from '../src/components/features/apps/app-card-presentation.js'

/**
 * One card renders every app, so the differences between a remote connector, a
 * first-party built-in and a locked entry are values decided here rather than a
 * second card component.
 */

const app = (overrides: Partial<AppSummaryRecord> = {}): AppSummaryRecord => ({
  aliases: [],
  appSource: 'nessie',
  categories: ['development'],
  connectionCount: 0,
  displayName: 'GitHub',
  distribution: 'remote',
  featured: false,
  featuredOrder: null,
  iconUrl: null,
  id: 'app-1',
  locked: false,
  managedByIntegration: false,
  name: 'github',
  primaryCategory: 'development',
  promptCount: null,
  resourceCount: null,
  shortDescription: 'Repositories, issues and pull requests.',
  slug: 'github',
  state: 'available',
  tags: [],
  toolCount: null,
  trustLevel: 'verified',
  vendor: null,
  ...overrides,
})

test('the detail route prefers the slug, falls back to the id, and escapes both', () => {
  assert.equal(appDetailHref(app()), '/admin/apps/github')
  assert.equal(appDetailHref(app(), 'accounts'), '/admin/apps/github?tab=accounts')
  // A pasted URL has to survive a rename, but an app with no slug yet still
  // has to be reachable.
  assert.equal(appDetailHref(app({ slug: null })), '/admin/apps/app-1')
  assert.equal(appDetailHref(app({ slug: 'a b/c' })), '/admin/apps/a%20b%2Fc')
})

test('an un-iconed app falls back to initials rather than to a shelf of identical tiles', () => {
  assert.equal(appIconInitials('Linear'), 'LI')
  assert.equal(appIconInitials('Google Drive'), 'GD')
  assert.equal(appIconInitials('  Notion   Calendar  '), 'NC')
  assert.equal(appIconInitials('x'), 'X')
  assert.equal(appIconInitials('   '), '?')
})

test('a built-in was never connected to anything, so it says available instead of connected', () => {
  assert.deepEqual(appCardStatus(app({ distribution: 'builtin' })), {
    kind: 'quiet',
    label: '● Always available',
  })
  // The exception is scoped to `available`: a built-in in any other state
  // reports that state like everything else.
  assert.deepEqual(appCardStatus(app({ distribution: 'builtin', state: 'error' })), {
    kind: 'indicator',
    count: null,
    description: 'Nessie could not reach this app the last time it tried.',
    label: 'Connection error',
    tone: 'danger',
  })
})

test('an available app shows no status at all — absence is the signal', () => {
  assert.deepEqual(appCardStatus(app()), { kind: 'none' })
})

test('every connection state is a dot, and the words survive as label + sentence', () => {
  assert.deepEqual(appCardStatus(app({ state: 'connecting' })), {
    kind: 'indicator',
    count: null,
    description: 'Setup has not finished. Open the app to see what it still needs.',
    label: 'Connecting',
    tone: 'accent',
  })
  assert.deepEqual(appCardStatus(app({ state: 'connected' })), {
    kind: 'indicator',
    count: null,
    description: 'One account is connected and working.',
    label: 'Connected',
    tone: 'success',
  })
  assert.deepEqual(appCardStatus(app({ state: 'auth_expired' })), {
    kind: 'indicator',
    count: null,
    description: 'Its sign-in has expired. Reconnect to put it back to work.',
    label: 'Needs reconnecting',
    tone: 'warning',
  })
  // Same dot as "connected", hollow at the render: the relationship exists, off.
  assert.deepEqual(appCardStatus(app({ state: 'paused' })), {
    kind: 'indicator',
    count: null,
    description: "This app's one account is switched off.",
    label: 'Turned off',
    tone: 'muted',
  })
  assert.deepEqual(appCardStatus(app({ state: 'disabled' })), {
    kind: 'quiet',
    label: 'Unavailable',
  })
  assert.deepEqual(appCardStatus(app({ state: 'unavailable' })), {
    kind: 'quiet',
    label: 'Not available right now',
  })
})

test('every dot has a sentence to show — a hint with no explanation is a dead hover', () => {
  const states = [
    'connecting', 'connected', 'multiple_accounts', 'auth_expired', 'error', 'paused',
  ] as const
  for (const state of states) {
    const status = appCardStatus(app({ connectionCount: 2, state }))
    assert.equal(status.kind, 'indicator', state)
    if (status.kind !== 'indicator') continue
    assert.ok(status.label.length > 0, state)
    // A sentence, not a restatement of the label: it says what to do or what
    // is true, so it ends in a full stop and is longer than the title.
    assert.ok(status.description.endsWith('.'), `${state}: ${status.description}`)
    assert.ok(status.description.length > status.label.length, state)
  }
})

test('a count appears only where it says something, and health decides its tone', () => {
  assert.deepEqual(appCardStatus(app({ connectionCount: 3, state: 'multiple_accounts' })), {
    kind: 'indicator',
    count: 3,
    description: '3 accounts are connected and working.',
    label: '3 accounts connected',
    tone: 'success',
  })
  // Health beats arithmetic: two accounts of which one has expired reads as an
  // amber dot carrying a 2, not a green one — the number says how many
  // accounts, the colour says whether they are all working. The sentence
  // claims "at least one", which is all the derived state actually proves.
  assert.deepEqual(appCardStatus(app({ connectionCount: 2, state: 'auth_expired' })), {
    kind: 'indicator',
    count: 2,
    description: '2 accounts are connected, and at least one needs signing in again.',
    label: 'Needs reconnecting',
    tone: 'warning',
  })
  assert.deepEqual(appCardStatus(app({ connectionCount: 2, state: 'error' })), {
    kind: 'indicator',
    count: 2,
    description: '2 accounts are connected, and at least one could not be reached.',
    label: 'Connection error',
    tone: 'danger',
  })
  // One account is the ordinary case, and a lone `1` beside a dot reads as a
  // rendering fault rather than as information.
  for (const state of ['connected', 'auth_expired', 'error', 'paused'] as const) {
    const status = appCardStatus(app({ connectionCount: 1, state }))
    assert.equal(status.kind === 'indicator' ? status.count : 'not an indicator', null, state)
  }
})

test('a built-in offers Open, not Connect — there is no account, only a surface', () => {
  assert.deepEqual(appCardAction(app({ distribution: 'builtin' })), {
    kind: 'link',
    href: '/admin/apps/github',
    label: 'Open',
    tone: 'secondary',
  })
})

test('new connections open review; account recovery opens the existing accounts', () => {
  // Connect happens in the AppConnectDialog on /admin/apps, so the card action is a
  // button and never needs a second route.
  assert.deepEqual(appCardAction(app()), {
    kind: 'connect',
    label: 'Connect',
    tone: 'primary',
  })
  assert.deepEqual(appCardAction(app({ state: 'auth_expired' })), {
    kind: 'link',
    href: '/admin/apps/github?tab=accounts',
    label: 'Reconnect',
    tone: 'secondary',
  })
  assert.deepEqual(appCardAction(app({ state: 'error' })), {
    kind: 'link',
    href: '/admin/apps/github?tab=accounts',
    label: 'Retry',
    tone: 'secondary',
  })
})

test('somebody else owning the decision disables the button rather than hiding it', () => {
  // A missing button reads as a missing feature; a disabled one with a reason
  // reads as somebody else's call.
  assert.deepEqual(appCardAction(app({ locked: true })), {
    kind: 'disabled',
    label: 'Connect',
    title: 'Managed by your admin.',
    tone: 'primary',
  })
  // The card keeps a plain sentence: `title` is a tooltip and cannot hold an
  // anchor. The detail hero renders the same sentence.
  assert.deepEqual(appCardAction(app({ managedByIntegration: true, state: 'auth_expired' })), {
    kind: 'disabled',
    label: 'Reconnect',
    title: 'Turned on for your team by its product, not connected here.',
    tone: 'primary',
  })
})

test('an integration-managed app says so even when it is also locked', () => {
  assert.equal(appUnavailableExplanation(app()), null)
  assert.deepEqual(appUnavailableExplanation(app({ locked: true })), {
    link: null,
    text: 'Managed by your admin.',
  })
  assert.deepEqual(appUnavailableExplanation(app({ locked: true, managedByIntegration: true })), {
    link: null,
    text: 'Turned on for your team by its product, not connected here.',
  })
})

test('each availability verdict is worded, and says who can change it', () => {
  // These used to return null, so the detail hero — whose whole job is to
  // explain — rendered a bare "Unavailable" with no sentence under it.
  const blocked = appUnavailableExplanation(app({ state: 'disabled', trustLevel: 'blocked' }))
  assert.match(blocked?.text ?? '', /Blocked for this organisation/)
  assert.match(blocked?.text ?? '', /An owner or admin can lift that/)

  const deprecated = appUnavailableExplanation(app({ state: 'disabled' }))
  assert.match(deprecated?.text ?? '', /No longer offered by its publisher/)
  assert.match(deprecated?.text ?? '', /An owner or admin can point you at a replacement/)

  const unreachable = appUnavailableExplanation(app({ state: 'unavailable' }))
  assert.match(unreachable?.text ?? '', /could not reach this app's server/)
  assert.match(unreachable?.text ?? '', /an owner or admin can look into it/)
})

test('a verdict is never worded over an app that is connected and working', () => {
  // The wording keys off the two action-less states, not off the raw flags, so
  // a blocked trust level on a live connection cannot produce a refusal.
  assert.equal(appUnavailableExplanation(app({ state: 'connected', trustLevel: 'blocked' })), null)
  assert.equal(appUnavailableExplanation(app({ state: 'error', trustLevel: 'blocked' })), null)
})

test('connecting offers the way on, without promising to resolve itself', () => {
  // `connecting` is `pending_setup`: an install waiting on a key nobody has
  // entered sits there indefinitely, so the label must not say "Finishing".
  // It was a *disabled* "Connecting…" beside a "Connecting…" pill — two
  // elements, one word, nothing to click — which read as a rendering fault on
  // the card. The state stays on the pill; the action is the doorway.
  assert.deepEqual(appCardAction(app({ state: 'connecting' })), {
    kind: 'link',
    href: appDetailHref(app({ state: 'connecting' }), 'accounts'),
    label: 'Finish setup',
    tone: 'secondary',
  })
})

test('the connecting indicator and its action never say the same word', () => {
  const status = appCardStatus(app({ state: 'connecting' }))
  const action = appCardAction(app({ state: 'connecting' }))
  assert.equal(status.kind, 'indicator')
  assert.notEqual(status.kind === 'indicator' ? status.label : null, action.kind === 'none' ? null : action.label)
})

test('paused opens the accounts tab to look, because nothing re-enables an install', () => {
  for (const state of ['connected', 'multiple_accounts'] as const) {
    assert.deepEqual(
      appCardAction(app({ state })),
      { kind: 'link', href: '/admin/apps/github?tab=accounts', label: 'Manage', tone: 'secondary' },
      state,
    )
  }
  // "Manage" promised a control the accounts tab does not have and no endpoint
  // backs: a paused install cannot be switched back on anywhere in the product.
  assert.deepEqual(appCardAction(app({ state: 'paused' })), {
    kind: 'link',
    href: '/admin/apps/github?tab=accounts',
    label: 'View accounts',
    tone: 'secondary',
  })
})

test('the two availability verdicts offer no card action — the detail page says why in words', () => {
  assert.deepEqual(appCardAction(app({ state: 'disabled' })), { kind: 'none' })
  assert.deepEqual(appCardAction(app({ state: 'unavailable' })), { kind: 'none' })
})

test('at most one attribute pill, and how an app is delivered earns none by itself', () => {
  assert.deepEqual(appKindPill(app({ distribution: 'builtin', featured: true })), {
    label: 'Featured',
    tone: 'accent',
  })
  assert.deepEqual(appKindPill(app({ distribution: 'builtin' })), {
    label: 'Built-in',
    tone: 'neutral',
  })
  assert.deepEqual(appKindPill(app()), { label: 'Remote', tone: 'info' })
  assert.equal(appKindPill(app({ distribution: 'package' })), null)
})

test('the meta line answers what do I get, and only names the publisher when it cannot', () => {
  assert.equal(appCardMeta(app({ toolCount: 5 })), '5 capabilities')
  assert.equal(appCardMeta(app({ toolCount: 1 })), '1 capability')
  // Zero is a probe result, not an un-probed app: it is reported, not hidden.
  assert.equal(appCardMeta(app({ toolCount: 0 })), '0 capabilities')
  assert.equal(appCardMeta(app({ toolCount: 2, vendor: 'GitHub, Inc.' })), '2 capabilities')
  assert.equal(appCardMeta(app({ vendor: 'GitHub, Inc.' })), 'By GitHub, Inc.')
  assert.equal(appCardMeta(app()), null)
})

test('the category label and the per-app test hook read from the record, not from the id', () => {
  assert.equal(appCategoryLabel(app({ primaryCategory: 'crm_sales' })), 'CRM & Sales')
  assert.equal(appCardTestId(app()), 'app-card-github')
  assert.equal(appCardTestId(app({ slug: null })), 'app-card-app-1')
})

test('a built-in app with an Integrations page connects there, in every state', () => {
  const page = '/admin/apps/integrations/google-workspace'
  const gmail = (overrides: Partial<AppSummaryRecord> = {}) =>
    app({ distribution: 'builtin', integrationPath: page, slug: 'gmail', ...overrides })
  // Not "Always available": it is connected through that page, like any account.
  assert.deepEqual(appCardStatus(gmail()), { kind: 'none' })
  assert.deepEqual(appCardAction(gmail()), { kind: 'open', href: page, label: 'Connect', tone: 'primary' })
  assert.deepEqual(appCardAction(gmail({ state: 'connected', connectionCount: 1 })),
    { kind: 'open', href: page, label: 'Manage', tone: 'secondary' })
  assert.deepEqual(appCardAction(gmail({ state: 'auth_expired', connectionCount: 1 })),
    { kind: 'open', href: page, label: 'Reconnect', tone: 'primary' })
  assert.deepEqual(appCardAction(gmail({ state: 'disabled' })), { kind: 'none' })
  // Its title opens the same page; any other app opens its detail page.
  assert.equal(appOpenHref(gmail()), page)
  assert.equal(appOpenHref(app()), '/admin/apps/github')
  // A built-in with nothing to connect keeps its old shape.
  assert.equal(appCardAction(app({ distribution: 'builtin' })).kind, 'link')
})

test('a built-in Google product the operator has not enabled says so instead of offering Connect', () => {
  const page = '/admin/apps/integrations/google-workspace'
  const drive = app({ distribution: 'builtin', integrationPath: page, operatorNotEnabled: true, slug: 'google-drive' })
  const why = 'The operator of this Nessie installation has to enable this Google service before it can be connected.'
  assert.deepEqual(appCardAction(drive), { kind: 'disabled', label: 'Not available yet', title: why, tone: 'primary' })
  // The detail hero says the same sentence beside the greyed button.
  assert.deepEqual(appUnavailableExplanation(drive), { link: null, text: why })
  // Once the operator enables it, the same row connects on its Integrations page again.
  assert.deepEqual(appCardAction({ ...drive, operatorNotEnabled: undefined }),
    { kind: 'open', href: page, label: 'Connect', tone: 'primary' })
})

test('a person asked to connect an app is sent to its page, told why not, or connects', () => {
  const asked = (overrides: Partial<AppSummaryRecord> = {}, availableForNewConnections = true) =>
    appConnectObstacle({ ...app(overrides), availableForNewConnections })
  assert.equal(asked(), null)
  // Another personal account beside the ones that are there.
  assert.equal(asked({ state: 'connected', connectionCount: 1 }), null)
  const page = '/admin/apps/integrations/google-workspace'
  assert.deepEqual(asked({ distribution: 'builtin', integrationPath: page }), { href: page, label: 'Connect' })
  assert.deepEqual(asked({ distribution: 'builtin' }), { href: '/admin/apps/github', label: 'Open' })
  for (const refused of [asked({ locked: true }), asked({ state: 'unavailable' }), asked({}, false)]) {
    assert.ok(refused && 'reason' in refused && refused.reason)
  }
})
