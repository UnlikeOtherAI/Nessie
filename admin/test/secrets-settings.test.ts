import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { dom, installDom, project } from './support/secret-settings.js'
import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { initializeTestLocalization } from './support/localization-assertions.js'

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
import type { SecretRecord } from '../src/facades/secrets/hooks.js'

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

const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')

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
