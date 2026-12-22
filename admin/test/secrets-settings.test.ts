import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { JSDOM } from 'jsdom'
import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { initializeTestLocalization } from './support/localization-assertions.js'

import {
  buildSecretCreateInput,
  CreateSecretDialog,
  SECRET_CREATION_SCOPES,
  secretCreationScopes,
} from '../src/components/features/settings/CreateSecretDialog.js'
import { secretScopeWritable } from '../src/lib/secret-scopes.js'

await initializeTestLocalization()
import {
  reachesViewer,
  resolveSecretRows,
  teamSecretRows,
  secretMatchesTab,
  SecretMetadataTable,
  type SecretRow,
  type SecretsTab,
} from '../src/components/features/settings/SecretMetadataTable.js'
import { ExpandableTable } from '../src/components/shared/ExpandableTable.js'
import { secretsPageWindow } from '../src/pages/settings/SecretsPanel.js'
import type { ProjectRecord } from '../src/lib/api-client.js'
import type { CreateSecretInput, SecretRecord } from '../src/facades/secrets/hooks.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const secret: SecretRecord = {
  createdAt: '2026-08-31T12:00:00.000Z',
  description: null,
  expiresAt: null,
  locked: false,
  name: 'STRIPE_API_KEY',
  provider: 'stripe',
  reference: 'secret_123',
  rotatedAt: null,
  scopeId: 'user-1',
  scopeType: 'personal',
  status: 'active',
  updatedAt: '2026-08-31T12:00:00.000Z',
  userName: null,
  webAddress: null,
  note: null,
  viewerMayManage: true,
}

const organizationSecret: SecretRecord = {
  ...secret,
  name: 'STRIPE_API_KEY',
  reference: 'secret_org',
  scopeId: 'org-1',
  scopeType: 'organization',
  viewerMayManage: false,
}

const project: ProjectRecord = {
  avatarAttachmentId: null,
  avatarEmoji: null,
  createdAt: '2026-08-31T12:00:00.000Z',
  id: 'project-1',
  memberCount: 1,
  name: 'Payments',
  organizationId: 'org-1',
}

const precedenceContext = { userId: 'user-1', teamId: 'team-1', projectId: 'project-1' }

// The page resolves precedence and pages the rows; the table is handed the
// page it should draw. These cases still speak in whole secret sets, so the
// helper does what `SecretsPanel` does before rendering.
type TableCase = {
  isLoading?: boolean
  onRevoke?: (secret: SecretRow) => void
  revokingReference?: string | null
  secrets?: SecretRecord[]
  tab?: SecretsTab
}

const tableElement = ({
  isLoading = false,
  onRevoke = () => undefined,
  revokingReference = null,
  secrets = [secret],
  tab = 'active',
}: TableCase = {}) =>
  // Show and Copy read the API client and the query client, as on the page.
  createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(ApiClientProvider, { client: {} as never },
      createElement(SecretMetadataTable, {
        isLoading,
        onEdit: () => undefined,
        onRevoke,
        revokingReference,
        rows: resolveSecretRows(secrets, precedenceContext)
          .filter((row) => secretMatchesTab(row, tab)),
        tab,
      })))

const renderTable = (props: TableCase = {}): string => renderToStaticMarkup(tableElement(props))

test('secret metadata is a semantic table with clear copy controls', () => {
  const html = renderTable()

  // `max(…, 100%)`: the scroll viewport's own `min-width: 100%` is a stylesheet
  // rule an inline `min-width` outranks, which left the table narrower than the
  // frame drawn around it.
  // Fixed widths keep Actions in view beside the settings sidebar at 1280 px.
  assert.match(html, new RegExp('<table class="admin-table w-full border-collapse" data-layout="fixed" '
    + 'style="min-width:max\\(52rem, 100%\\);table-layout:fixed">'))
  assert.match(html, /<caption class="sr-only">Secrets table<\/caption>/)
  assert.match(html, /<th[^>]*scope="col"[^>]*><span[^>]*>Secret key<\/span><\/th>/)
  assert.match(html, /<th[^>]*scope="col"[^>]*><span[^>]*>Reference<\/span><\/th>/)
  assert.match(html, /STRIPE_API_KEY/)
  assert.match(html, /secret_123/)
  assert.match(html, /aria-label="Copy Secret key"/)
  assert.match(html, /aria-label="Copy Reference"/)
  assert.match(html, /type="button"[^>]*>Revoke<\/button>/)
  // The value is behind Show and Copy, in private DOM, under the key the viewer may manage.
  assert.match(html, /data-nessie-private="secret-value"/)
  assert.match(html, /aria-label="Show the value of STRIPE_API_KEY"/)
  assert.match(html, /aria-label="Copy the value of STRIPE_API_KEY"/)
  assert.match(html, /aria-label="Edit STRIPE_API_KEY"/)
})

test('a key the viewer may not manage offers no Show, Copy, Edit or Revoke', () => {
  const html = renderTable({ secrets: [organizationSecret] })
  assert.doesNotMatch(html, /data-nessie-private="secret-value"/)
  assert.doesNotMatch(html, />Show</)
  assert.doesNotMatch(html, />Edit</)
  assert.doesNotMatch(html, />Revoke</)
})

test('a key\'s login details sit under its name', () => {
  const html = renderTable({ secrets: [{ ...secret, userName: 'ops@example.com', webAddress: 'https://dash.example' }] })
  assert.match(html, /ops@example\.com · https:\/\/dash\.example/)
})

test('the table is never wrapped in a card of its own', () => {
  // docs/standards/design-system.md → no nesting: the table owns its frame, so
  // the page must not put an `admin-card` around it as this surface once did.
  assert.doesNotMatch(renderTable(), /admin-card/)
})

test('the loading table keeps its shape with skeleton rows; the empty state breaks out of the frame', () => {
  const loading = renderTable({ isLoading: true, secrets: [] })
  const empty = renderTable({ secrets: [] })

  // Loading: the table's real shape (columns, header) stays put — a DataTable
  // skeleton, not a placeholder sentence — while rows fill with pulse bars.
  assert.match(loading, /<table /)
  assert.match(loading, /<thead>/)
  assert.match(loading, /<tbody>/)
  assert.match(loading, /animate-pulse/)
  assert.doesNotMatch(loading, /Loading secrets/)

  // Empty: no genuinely empty table pretending to hold rows — the shared
  // EmptyState card replaces the frame entirely.
  assert.doesNotMatch(empty, /<table/)
  assert.match(empty, /admin-empty-state/)
  assert.match(empty, /No keys reach you yet/)
})

test('the two tabs split live secrets from dead ones, and each drops the column the other needs', () => {
  const revoked: SecretRecord = { ...secret, reference: 'secret_dead', status: 'revoked' }
  const active = renderTable({ secrets: [secret, revoked], tab: 'active' })
  const dead = renderTable({ secrets: [secret, revoked], tab: 'revoked' })

  assert.match(active, /secret_123/)
  assert.doesNotMatch(active, /secret_dead/)
  // The tab is the status, so the Active tab does not repeat it in a column.
  assert.doesNotMatch(active, /<span[^>]*>Status<\/span>/)
  assert.match(active, /<span[^>]*>Where it comes from<\/span>/)

  assert.match(dead, /secret_dead/)
  assert.doesNotMatch(dead, /secret_123/)
  // Revoked and expired are different facts and this tab holds both, so it
  // keeps a Status column — and drops Where it comes from and Revoke, which are
  // meaningless for a secret that no longer resolves.
  assert.match(dead, /<span[^>]*>Status<\/span>/)
  assert.doesNotMatch(dead, /<span[^>]*>Where it comes from<\/span>/)
  assert.doesNotMatch(dead, />Revoke<\/button>/)
})

test('the list names whose each key is, since it shows every level that reaches the person', () => {
  const teamSecret = { ...secret, reference: 'secret_team', scopeId: 'team-1', scopeType: 'team' as const }
  const html = renderTable({ secrets: [organizationSecret, teamSecret, secret] })

  assert.match(html, /<span[^>]*>Scope<\/span>/)
  assert.match(html, /Organisation/)
  assert.match(html, /Team/)
  assert.match(html, /Personal/)
})

test('the list shows every level that reaches the person, never another team’s or another person’s', () => {
  const teamSecret = { ...secret, reference: 'secret_team', scopeId: 'team-1', scopeType: 'team' as const }
  const projectSecret = { ...secret, reference: 'secret_project', scopeId: 'project-1', scopeType: 'project' as const }

  assert.equal(reachesViewer(organizationSecret, precedenceContext), true)
  assert.equal(reachesViewer(teamSecret, precedenceContext), true)
  assert.equal(reachesViewer(projectSecret, precedenceContext), true)
  assert.equal(reachesViewer(secret, precedenceContext), true)

  // Another team's, project's or person's secret is nobody else's business.
  assert.equal(reachesViewer({ ...teamSecret, scopeId: 'team-9' }, precedenceContext), false)
  assert.equal(reachesViewer({ ...projectSecret, scopeId: 'project-9' }, precedenceContext), false)
  assert.equal(reachesViewer({ ...secret, scopeId: 'user-9' }, precedenceContext), false)
})

test('the tab split belongs to the page, so the strip can count both tabs at once', () => {
  const revoked: SecretRecord = { ...secret, reference: 'secret_dead', status: 'revoked' }
  const expired: SecretRecord = { ...secret, reference: 'secret_old', status: 'expired' }
  const rows = resolveSecretRows([secret, revoked, expired], precedenceContext)

  assert.deepEqual(
    rows.filter((row) => secretMatchesTab(row, 'active')).map((row) => row.reference),
    ['secret_123'],
  )
  // Revoked and expired are different facts and one tab holds both, which is
  // what the count beside "Revoked" has to say.
  assert.deepEqual(
    rows.filter((row) => secretMatchesTab(row, 'revoked')).map((row) => row.reference),
    ['secret_dead', 'secret_old'],
  )
})

test('a page of secrets names its range and never runs off the end of the list', () => {
  assert.deepEqual(secretsPageWindow(40, 0, 25), {
    end: 25,
    label: '1–25 of 40',
    page: 0,
    pageCount: 2,
    start: 0,
  })
  assert.deepEqual(secretsPageWindow(40, 1, 25), {
    end: 40,
    label: '26–40 of 40',
    page: 1,
    pageCount: 2,
    start: 25,
  })

  // An empty tab still draws its footer, so it still needs a page and a count.
  assert.deepEqual(secretsPageWindow(0, 0, 25), {
    end: 0,
    label: 'No keys',
    page: 0,
    pageCount: 1,
    start: 0,
  })

  // Revoking the last row on page two moves it to the other tab. The stored
  // page is now past the end; reading it clamps rather than drawing an empty
  // table under a live Previous button.
  assert.deepEqual(secretsPageWindow(25, 1, 25), {
    end: 25,
    label: '1–25 of 25',
    page: 0,
    pageCount: 1,
    start: 0,
  })
})

test('the narrower secret is Effective and the one it beats says who beat it', () => {
  const html = renderTable({ secrets: [organizationSecret, secret] })

  assert.match(html, />Effective</)
  assert.match(html, /Overridden by personal/)
})

test('a secret pinned by a lock above is shown, dimmed, and says who decided', () => {
  const locked = { ...organizationSecret, locked: true }
  const html = renderTable({ secrets: [locked, secret] })

  // Shown rather than hidden — the same bargain `ScopedSettingGate` strikes —
  // so nobody is left wondering where their credential went.
  assert.match(html, /secret_123/)
  assert.match(html, /Locked by organisation/)
  assert.match(html, /<tr class="opacity-60">/)
  // The locking level itself is the one in force, and says so.
  assert.match(html, />Effective</)
  assert.match(html, />Locked</)
  // A lock is not an override: naming a winner below would be a lie.
  assert.doesNotMatch(html, /Overridden by/)
})

test('a locked row keeps its Revoke button when the viewer may manage it', () => {
  const locked = { ...organizationSecret, locked: true }
  const memberHtml = renderTable({ secrets: [locked, secret] })
  assert.equal(memberHtml.match(/>Revoke<\/button>/g)?.length, 1)

  const adminHtml = renderTable({ secrets: [{ ...locked, viewerMayManage: true }, secret] })
  assert.equal(adminHtml.match(/>Revoke<\/button>/g)?.length, 2)
})

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/settings/keys',
})

const React = await import('react')
const { act, createElement: h, useState } = React
const { createRoot } = await import('react-dom/client')

const installDom = () => {
  // React's IE value-change polyfill is keyed on `attachEvent` existing, and
  // then calls `detachEvent` when the watched input loses focus. Shimming only
  // the first half makes any unmount of a focused field throw from inside
  // react-dom — noise that looks like a product failure and is not one.
  const previousEventShims = (['attachEvent', 'detachEvent'] as const).map((name) => [
    name,
    Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, name),
  ] as const)
  for (const [name] of previousEventShims) {
    Object.defineProperty(dom.window.HTMLElement.prototype, name, {
      configurable: true,
      value: () => undefined,
    })
  }
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    EventTarget: dom.window.EventTarget,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    MouseEvent: dom.window.MouseEvent,
    navigator: dom.window.navigator,
    Node: dom.window.Node,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    for (const [name, descriptor] of previousEventShims) {
      if (descriptor) Object.defineProperty(dom.window.HTMLElement.prototype, name, descriptor)
      else Reflect.deleteProperty(dom.window.HTMLElement.prototype, name)
    }
  }
}


test('copying a secret reference announces useful feedback', async () => {
  const restoreDom = installDom()
  const previousClipboard = Object.getOwnPropertyDescriptor(dom.window.navigator, 'clipboard')
  const copied: string[] = []
  Object.defineProperty(dom.window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (value: string) => { copied.push(value) } },
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(tableElement())
    })
    const copyReference = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Copy Reference"]',
    )
    assert.ok(copyReference)

    await act(async () => copyReference.click())

    assert.deepEqual(copied, ['secret_123'])
    assert.equal(copyReference.textContent, 'Copied')
    assert.match(container.textContent ?? '', /Reference copied to clipboard\./)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    if (previousClipboard) Object.defineProperty(dom.window.navigator, 'clipboard', previousClipboard)
    else Reflect.deleteProperty(dom.window.navigator, 'clipboard')
    restoreDom()
  }
})

test('clicking Revoke delegates directly to the parent without opening a duplicate dialog', async () => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const revoked: SecretRow[] = []

  try {
    await act(async () => {
      root.render(tableElement({ onRevoke: (row) => revoked.push(row) }))
    })
    const revokeButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Revoke',
    )
    assert.ok(revokeButton)
    await act(async () => revokeButton.click())
    assert.equal(revoked.length, 1)
    assert.equal(revoked[0]?.name, 'STRIPE_API_KEY')
    assert.equal(revoked[0]?.reference, 'secret_123')
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    restoreDom()
  }
})

test('SecretsPanel owns one revoke confirmation dialog naming the secret key, not its raw reference', () => {
  const panel = readFileSync(
    fileURLToPath(new URL('../src/pages/settings/SecretsPanel.tsx', import.meta.url)),
    'utf8',
  )
  assert.match(panel, /useState<SecretRow \| null>\(null\)/)
  assert.match(panel, /body=\{t\('secrets\.revokeConfirmation', \{ name: pendingRevoke\?\.name \?\? '' \}\)\}/)
  assert.match(panel, /variables=\{pendingRevoke\?\.reference \?\? null\}/)
})

test('an Admin table stays in its own surface', async () => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(tableElement())
    })
    assert.equal(container.querySelector('button[aria-label="Expand Keys table"]'), null)
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    restoreDom()
  }
})

test('an enabled content table opens in a near-fullscreen dialog', async () => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(h(
        ExpandableTable,
        { expandable: true, label: 'Message table' },
        h('table', null, h('tbody', null, h('tr', null, h('td', null, 'Cell')))),
      ))
    })
    const expand = container.querySelector<HTMLButtonElement>('button[aria-label="Expand Message table"]')
    assert.ok(expand)

    await act(async () => expand.click())

    // The dialog is portalled out of this mount's container
    // (components/overlays/OverlayPortal.tsx), so it is read from the document.
    const dialog = dom.window.document.querySelector<HTMLElement>('[role="dialog"]')
    assert.ok(dialog)
    assert.equal(dialog.style.width, 'calc(100vw - 2rem)')
    assert.match(dialog.style.height, /100dvh/)
    assert.match(dialog.style.height, /safe-area-inset-top/)
    assert.match(dialog.style.height, /safe-area-inset-bottom/)
    assert.ok(dialog.querySelector('table'))

    const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')
    assert.ok(close)
    await act(async () => close.click())
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    restoreDom()
  }
})

/** The form's "Available to" choice, when the page has more than one to offer. */
const audiences = () => [...dom.window.document.querySelectorAll<HTMLElement>('[role="dialog"] [role="radio"]')]

type DialogHarnessProps = {
  onCreate: (input: CreateSecretInput) => Promise<unknown>
  viewerIsOrganizationAdmin?: boolean
}

const SecretDialogHarness = ({
  onCreate,
  viewerIsOrganizationAdmin = true,
}: DialogHarnessProps) => {
  const [open, setOpen] = useState(false)
  return h(
    React.Fragment,
    null,
    h('button', { onClick: () => setOpen(true), type: 'button' }, 'Add a key'),
    h(CreateSecretDialog, {
      onClose: () => setOpen(false),
      onCreate,
      onSaved: () => setOpen(false),
      open,
      pending: false,
      projects: [project],
      scopeIds: { organization: 'org-1', team: 'team-1' },
      viewerIsOrganizationAdmin,
    }),
  )
}

const openDialog = async (
  container: HTMLElement,
  root: ReturnType<typeof createRoot>,
  props: DialogHarnessProps,
) => {
  await act(async () => {
    root.render(h(SecretDialogHarness, props))
  })
  const opener = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Add a key',
  )
  assert.ok(opener)
  await act(async () => opener.click())
}

test('the secret dialog opens and closes through the shared modal shell', async () => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await openDialog(container, root, { onCreate: async () => undefined })
    // The dialog is portalled out of this mount's container
    // (components/overlays/OverlayPortal.tsx), so it is read from the document.
    assert.ok(dom.window.document.querySelector('[role="dialog"]'))
    // No hardcoded id — `FormField` mints its own via `useId()` — so focus is
    // pinned with `initialFocusRef` instead. Without it the shell focuses its
    // own close cross, which precedes the form in the DOM.
    //
    // Compared as a boolean, never `assert.equal(node, node)`: a failed
    // strict-equal on two DOM nodes sends `util.inspect` through JSDOM's
    // prototype graph to build a diff, which took this file's process past
    // 13 GB and 100 seconds before the runner killed it. The failure it was
    // hiding is this very assertion.
    const nameInput = dom.window.document.querySelector<HTMLInputElement>(
      'input[placeholder="API_KEY"]',
    )
    assert.ok(nameInput)
    assert.equal(dom.window.document.activeElement === nameInput, true)

    const close = dom.window.document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')
    assert.ok(close)
    await act(async () => close.click())
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    restoreDom()
  }
})

test('the secret dialog shows field errors on submit instead of disabling Save', async () => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  let creates = 0

  try {
    await openDialog(container, root, { onCreate: async () => { creates += 1 } })
    const form = dom.window.document.querySelector<HTMLFormElement>('[role="dialog"] form')
    const save = [...(form?.querySelectorAll('button') ?? [])].find((button) =>
      button.textContent?.includes('Save secret'))
    assert.ok(form)
    assert.ok(save)
    assert.equal(form.noValidate, true)
    assert.equal(save.disabled, false)

    await act(async () => save.click())
    assert.equal(dom.window.document.querySelector('input[aria-invalid="true"]') !== null, true)
    assert.match(dom.window.document.body.textContent ?? '', /Enter a key name\./)
    assert.match(dom.window.document.body.textContent ?? '', /Enter a value\./)
    assert.equal(creates, 0)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    restoreDom()
  }
})

test('the lock switch exists exactly where something sits below', async () => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const lockSwitch = () => dom.window.document.querySelector('[role="switch"]')

  try {
    // Personal is the bottom of the chain: a lock there would pin nobody, and
    // the API refuses it outright, so the control is absent rather than inert.
    await openDialog(container, root, { onCreate: async () => undefined })
    assert.equal(lockSwitch(), null)
    // One form saves a key for any level the viewer's role may write, opening
    // on their own. It names the working team and no other: nothing here is a
    // list of teams to pick from.
    assert.deepEqual(audiences().map((radio) => radio.textContent),
      ['Only me', 'A project', 'This team', 'The whole organisation'])
    assert.equal(audiences()[0]?.getAttribute('aria-checked'), 'true')
    assert.equal(dom.window.document.querySelector('select'), null)

    // The team's and the organisation's have levels below them.
    await act(async () => audiences()[2]?.click())
    assert.ok(lockSwitch())
    await act(async () => audiences()[3]?.click())
    assert.ok(lockSwitch())
  } finally {
    await act(async () => root.unmount())
    container.remove()
    restoreDom()
  }
})

test('the creation dialog prepares the scoped vault request and never treats invalid input as creatable', () => {
  assert.deepEqual(
    buildSecretCreateInput({
      locked: false,
      name: 'stripe_api_key',
      scopeId: 'project-1',
      scopeType: 'project',
      value: 'temporary-test-value',
    }),
    {
      name: 'STRIPE_API_KEY',
      scopeId: 'project-1',
      scopeType: 'project',
      value: 'temporary-test-value',
    },
  )
  assert.equal(
    buildSecretCreateInput({
      locked: false,
      name: 'stripe-key',
      scopeId: '',
      scopeType: 'personal',
      value: 'temporary-test-value',
    }),
    null,
  )
  assert.equal(
    buildSecretCreateInput({
      locked: false,
      name: 'STRIPE_API_KEY',
      scopeId: '',
      scopeType: 'project',
      value: 'temporary-test-value',
    }),
    null,
  )
  // A team or organisation secret always names its level; the page supplies it.
  assert.equal(
    buildSecretCreateInput({
      locked: true,
      name: 'STRIPE_API_KEY',
      scopeId: '',
      scopeType: 'team',
      value: 'temporary-test-value',
    }),
    null,
  )
})

test('a lock is sent only from a scope that can hold one', () => {
  assert.deepEqual(
    buildSecretCreateInput({
      locked: true,
      name: 'STRIPE_API_KEY',
      scopeId: 'org-1',
      scopeType: 'organization',
      value: 'temporary-test-value',
    }),
    {
      locked: true,
      name: 'STRIPE_API_KEY',
      scopeId: 'org-1',
      scopeType: 'organization',
      value: 'temporary-test-value',
    },
  )
  // Personal cannot lock, so a stale switch value never reaches the API — the
  // form drops it rather than letting the request 400.
  assert.deepEqual(
    buildSecretCreateInput({
      locked: true,
      name: 'STRIPE_API_KEY',
      scopeId: '',
      scopeType: 'personal',
      value: 'temporary-test-value',
    }),
    {
      name: 'STRIPE_API_KEY',
      scopeType: 'personal',
      value: 'temporary-test-value',
    },
  )
})

test('a key is saved for one of four levels, the narrowest first', () => {
  assert.deepEqual(SECRET_CREATION_SCOPES, ['personal', 'project', 'team', 'organization'])
})

test('only personal is anyone’s; every level above it is an organisation owner’s', () => {
  const owner = { viewerIsOrganizationAdmin: true }
  const other = { viewerIsOrganizationAdmin: false }
  for (const scope of ['project', 'team', 'organization'] as const) {
    assert.equal(secretScopeWritable(scope, owner), true, scope)
    // `canManageSecretScope` refuses a member and an admin alike.
    assert.equal(secretScopeWritable(scope, other), false, scope)
  }
  assert.equal(secretScopeWritable('personal', other), true)

  assert.deepEqual(secretCreationScopes(owner), ['personal', 'project', 'team', 'organization'])
  // Anybody else saves their own and is told who saves the rest.
  assert.deepEqual(secretCreationScopes(other), ['personal'])
})

test('everybody is offered "Add a key": their own is always theirs to save', () => {
  const panel = readFileSync(
    fileURLToPath(new URL('../src/pages/settings/SecretsPanel.tsx', import.meta.url)),
    'utf8',
  )
  assert.match(panel, /const viewerIsOrganizationAdmin = useIsOrganizationAdmin\(\)/)
  assert.match(panel, /label: t\('secrets\.addKey'\)/)
  assert.match(panel, /viewerIsOrganizationAdmin=\{viewerIsOrganizationAdmin\}/)
  assert.doesNotMatch(panel, /canCreate/)
})

// Who a key is for is a row of radios; picking one is a click. These cases
// assert what the form offers rather than typing a key into it: once an
// earlier file left a focused input from another window, React's IE input
// fallback throws on every focus and typed text never reaches state. What a
// save posts is `buildSecretCreateInput`, above.
const pickers = () => [...dom.window.document.querySelectorAll<HTMLSelectElement>('select')]

test('an organisation owner may pick Project, and is then asked which project', async () => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await openDialog(container, root, { onCreate: async () => undefined, viewerIsOrganizationAdmin: true })
    const [own, forProject] = audiences()
    assert.ok(own && forProject, 'a choice of who the key is for')
    assert.deepEqual(audiences().map((radio) => radio.textContent),
      ['Only me', 'A project', 'This team', 'The whole organisation'])
    // Personal first, as it always opens.
    assert.equal(own.getAttribute('aria-checked'), 'true')
    assert.doesNotMatch(dom.window.document.body.textContent ?? '', /Only an organisation owner/)

    await act(async () => forProject.click())
    const [project] = pickers()
    assert.ok(project, 'picking Project asks which project')
    assert.deepEqual(Array.from(project.options, (option) => option.value), ['', 'project-1'])
    const form = project.closest('form')
    const save = [...(form?.querySelectorAll('button') ?? [])].find((button) =>
      button.textContent?.includes('Save secret'))
    assert.ok(form)
    assert.ok(save)
    assert.equal(project.required, true)
    assert.equal(form.noValidate, true)
    await act(async () => save.click())
    assert.equal(project.getAttribute('aria-invalid'), 'true')
    assert.match(dom.window.document.body.textContent ?? '', /Choose a project\./)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    restoreDom()
  }
})

test('anyone else is offered their own key only, and told who saves a project’s', async () => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await openDialog(container, root, { onCreate: async () => undefined, viewerIsOrganizationAdmin: false })
    assert.ok(dom.window.document.querySelector('[role="dialog"]'))
    // No Project to pick, so no choice at all: Personal is the only write left.
    assert.equal(audiences().length, 0)
    assert.equal(pickers().length, 0)
    assert.match(
      dom.window.document.body.textContent ?? '',
      /Saved as your own secret\. Only an organisation owner or admin can save a Project, Team, Organisation secret\./,
    )
  } finally {
    await act(async () => root.unmount())
    container.remove()
    restoreDom()
  }
})

test('team keys keep every admitted project and resolve each with its own locks', () => {
  const projects = [project, { ...project, id: 'project-2', name: 'Photos' }]
  const locked = { ...secret, reference: 'locked', locked: true, scopeId: 'team-1', scopeType: 'team' as const }
  const other = { ...locked, reference: 'other', scopeId: 'other-team' }
  const keys = projects.map(row => ({ ...secret, scopeType: 'project' as const, scopeId: row.id, reference: row.id }))
  const rows = teamSecretRows([locked, ...keys, other], precedenceContext, projects)
  assert.deepEqual(rows.map(row => row.reference), ['locked', 'project-1', 'project-2'])
  assert.deepEqual(rows.slice(1).map(row => row.projectName), ['Payments', 'Photos'])
  assert.ok(rows.slice(1).every(row => row.lockedBy?.scopeType === 'team'))
})
