import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import * as ReactNamespace from 'react'
import { initializeTestLocalization } from './support/localization-assertions.js'
import type { CreateSecretInput } from '../src/facades/secrets/hooks.js'
import { dom, installDom, project } from './support/secret-settings.js'
import {
  buildSecretCreateInput,
  CreateSecretDialog,
  SECRET_CREATION_SCOPES,
  secretCreationScopes,
} from '../src/components/features/settings/CreateSecretDialog.js'
import { secretScopeWritable } from '../src/lib/secret-scopes.js'

await initializeTestLocalization()

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const React = await import('react')
const { act, createElement: h, useState } = React
const { createRoot } = await import('react-dom/client')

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
