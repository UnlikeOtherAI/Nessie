import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import * as ReactNamespace from 'react'

import { ExecutorDesktopCompanionPanel } from '../src/components/features/executors/ExecutorDesktopCompanionPanel.js'
import { ShellEnvironmentProvider } from '../src/providers/ShellEnvironmentProvider.js'
import { initializeTestLocalization } from './support/localization-assertions.js'
import type {
  ExecutorCompanionAvailability,
  ExecutorCompanionStatusResponse,
} from '../src/lib/executor-companion.js'

/**
 * Rule zero applies to a capability's absence as much as its presence. The
 * panel used to answer any companion error by rendering `null`, so on a Linux
 * or Windows release it simply vanished and the person standing at
 * Agents → Executors was told nothing at all. The contract now is: the shell
 * answers with an availability state and a person-readable reason, and the
 * panel always says something — controls when the device can host an executor,
 * one explanatory card when it cannot.
 */

;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/executors',
})

const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
await initializeTestLocalization()

const response = (
  availability: ExecutorCompanionAvailability,
  reason: string,
  operationKeys: string[] = ['file.read'],
  overrides: Partial<ExecutorCompanionStatusResponse> = {},
): ExecutorCompanionStatusResponse => ({
  availability,
  executors: [{
    daemonStatus: 'stopped',
    executorId: 'exec-1',
    operationKeys,
    workspaceConfigured: true,
    workspaceLabel: 'Nessie work',
  }],
  // The default is every non-Mac and a Mac with neither the nested helper nor an
  // install, which is what the cases below are about.
  menuBar: { openable: false, supervising: false },
  platform: 'linux',
  reason,
  ...overrides,
})

const domGlobals = (extra: Record<string, unknown>) => ({
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  navigator: dom.window.navigator,
  window: Object.assign(dom.window, extra),
})

const renderPanel = async (input: {
  desktop: boolean
  /** `null` is a Mac standing at Executors with nothing paired through Desktop. */
  executorId?: string | null
  status?: ExecutorCompanionStatusResponse
  statusError?: string
}): Promise<string> => {
  const invoked: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      invoke: async () => {
        if (!input.status) throw input.statusError ?? 'companion unavailable'
        return input.status
      },
    },
    __nessieDesktopPlatform: 'linux',
  }
  const globals = domGlobals(input.desktop ? invoked : {})
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  if (!input.desktop) {
    delete (dom.window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
    delete (dom.window as unknown as Record<string, unknown>).__nessieDesktopPlatform
  }
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(
      h(
        ShellEnvironmentProvider,
        null,
        h(ExecutorDesktopCompanionPanel, {
          executorId: input.executorId === null ? undefined : input.executorId ?? 'exec-1',
        }),
      ),
    )
  })
  const html = container.innerHTML
  await act(async () => root.unmount())
  container.remove()
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete (globalThis as Record<string, unknown>)[key]
  }
  return html
}

test('the panel stays absent in a browser, where there is no companion to describe', async () => {
  assert.equal(await renderPanel({ desktop: false }), '')
})

test('an available companion renders the pairing and daemon controls', async () => {
  const html = await renderPanel({ desktop: true, status: response('available', 'Ready.') })
  assert.match(html, /Nessie Desktop companion/)
  assert.match(html, /Start computer/)
  assert.doesNotMatch(html, /Save folder permissions|Change folder|type="checkbox"/)
  assert.match(html, /Folder:.*Nessie work/)
  assert.doesNotMatch(html, /Change folder/)
  assert.match(html, /Forget pairing on this computer/)
  assert.equal((html.match(/checked=""/g) ?? []).length, 0)
  assert.doesNotMatch(html, /C:\\Users|\/home\//)
  assert.match(html, /Files an agent reads are sent to Nessie and its model provider/)
  assert.doesNotMatch(html, /receives no .*executor runtime output/)
})

/**
 * Without the Mac's menu bar app the folder was picked in Nessie Desktop, when
 * the computer was connected. Sending the person to Nessie Computer for it sent
 * them to an app this computer does not have.
 */
test('a Windows or Linux computer connected in Nessie Desktop is told where its folder comes from', async () => {
  for (const platform of ['windows', 'linux'] as const) {
    const html = await renderPanel({ desktop: true, status: { ...response('available', 'Ready.'), platform } })
    assert.match(html, /only the folder chosen when this computer was connected in Nessie Desktop/)
    assert.doesNotMatch(html, /set only in Nessie Computer/)
  }
})

// The remedy is the companion's to word — it knows what this machine is missing
// and it is the only side that can say so without leaking a local path.
test('a device that cannot host an executor gets one card carrying the shell’s reason', async () => {
  for (const availability of [
    'runtime_missing',
    'unsigned_release',
    'unsupported_platform',
  ] as const) {
    const reason = `Reason for ${availability}. Reinstall from the signed release.`
    const html = await renderPanel({ desktop: true, status: response(availability, reason) })
    assert.match(html, /Nessie Desktop companion/)
    assert.match(html, new RegExp(reason.replace(/[.]/g, '\\.')))
    assert.doesNotMatch(html, /Start computer/, `${availability} offers no daemon control`)
    assert.doesNotMatch(html, /Folder permissions/)
    assert.equal((html.match(/<section/g) ?? []).length, 1, `${availability} renders one explanation`)
  }
})

// workspace_only is the one state that is both: the machine really can pair, so
// the controls stay, and the card says what it will not be able to do.
test('workspace_only keeps the controls and adds the explanation beside them', async () => {
  const reason =
    'This computer can pair as an executor for file review and drafts. Sandboxed commands, browsers and coding sessions need virtualization: add your user to the kvm group and sign in again.'
  const html = await renderPanel({ desktop: true, status: response('workspace_only', reason) })
  assert.match(html, /This computer can pair for file review and drafts/)
  assert.match(html, /add your user to the kvm group/)
  assert.match(html, /Start computer/)
})

test('a native command error remains visible verbatim', async () => {
  const message = 'Signed companion refused this exact local action.'
  const html = await renderPanel({ desktop: true, statusError: message })
  assert.match(html, /Nessie Desktop companion/)
  assert.match(html, new RegExp(message.replace(/[.]/g, '\\.')))
  assert.doesNotMatch(html, /Nessie Desktop could not complete/)
  assert.match(html, />Retry</)
  assert.doesNotMatch(html, /Start computer|Stop computer|Forget pairing/)
})

test('a local pairing awaiting confirmation cannot be started', async () => {
  const status = response('available', 'Ready.')
  const html = await renderPanel({
    desktop: true, status: { ...status, executors: status.executors.map(entry => ({
      ...entry, daemonStatus: 'awaiting_confirmation' as const,
    })) },
  })
  assert.match(html, /Finish connecting this computer before starting it/)
  assert.doesNotMatch(html, /Start computer|Stop computer/)
})

/**
 * Nessie Desktop ships the Nessie Executor menu bar app inside its own bundle, so
 * a Mac needs no second download to become an executor. Rule zero applies to that
 * copy as much as to anything else: if nothing on screen opens it, it is not
 * shipped, it is merely present on disk.
 */
const macResponse = (
  menuBar: { openable: boolean; supervising: boolean },
  daemonStatus: 'running' | 'stopped' = 'stopped',
): ExecutorCompanionStatusResponse => ({
  ...response('available', 'Ready.', ['file.read'], { menuBar, platform: 'macos' }),
  executors: [{
    daemonStatus,
    executorId: 'exec-1',
    operationKeys: ['file.read'],
    workspaceConfigured: true,
    workspaceLabel: 'Nessie work',
  }],
})

test('a Mac carrying the menu bar app has a way to open it', async () => {
  const html = await renderPanel({
    desktop: true,
    status: macResponse({ openable: true, supervising: false }),
  })
  assert.match(html, /Open Nessie Computer/)
  assert.match(html, /Choose folders and programs in Nessie Computer/)
  assert.match(html, /Folders and programs are set only in Nessie Computer on this computer/)
  // Nothing is supervising yet, so Desktop's own daemon control stays.
  assert.match(html, /Start computer/)
})

test('the doorway is there before anything is paired through Desktop', async () => {
  const html = await renderPanel({
    desktop: true,
    executorId: null,
    status: macResponse({ openable: true, supervising: false }),
  })
  assert.match(html, /Nessie Computer on this Mac/)
  assert.match(html, /Open Nessie Computer/)
  // Desktop has no pairing of its own here, so it offers none of its controls.
  assert.doesNotMatch(html, /Start computer/)
  assert.doesNotMatch(html, /Folder permissions/)
})

test('a build with nothing to open offers nothing, on a Mac or anywhere else', async () => {
  const html = await renderPanel({
    desktop: true,
    status: macResponse({ openable: false, supervising: false }),
  })
  assert.doesNotMatch(html, /Open Nessie Computer/)
  assert.equal(await renderPanel({ desktop: true, executorId: null, status: macResponse({ openable: false, supervising: false }) }), '')
})

/**
 * The failure this replaces: two supervisors offering the same start button, one
 * of which loses the race for the daemon lease and reports a refusal the person
 * had no way to predict. Desktop says who has the daemon instead.
 */
test('while the menu bar app has the daemon, Desktop says so instead of offering a start', async () => {
  const html = await renderPanel({
    desktop: true,
    status: macResponse({ openable: true, supervising: true }),
  })
  assert.match(html, /is running this Mac/)
  assert.match(html, /Use its menu bar icon to pause or resume it/)
  assert.doesNotMatch(html, /Start computer/)
  assert.doesNotMatch(html, /Stop computer/)
  // And the way across is still on screen: deferring is not the same as a dead end.
  assert.match(html, /Open Nessie Computer/)
})

/** A daemon Desktop started itself stays Desktop's to stop. */
test('Desktop keeps the stop button for a daemon it started itself', async () => {
  const html = await renderPanel({
    desktop: true,
    status: macResponse({ openable: true, supervising: false }, 'running'),
  })
  assert.match(html, /Stop computer/)
})

/**
 * The shell ships on its own schedule and the admin it loads is always the
 * newest one, so a Nessie Desktop built before the menu bar app existed answers
 * without that field. It must read as "no menu bar app here", not as a crash
 * that takes the whole Executors panel down with it.
 */
test('a shell that predates the menu bar app still renders its own controls', async () => {
  const older = response('available', 'Ready.')
  delete (older as Partial<ExecutorCompanionStatusResponse>).menuBar
  const html = await renderPanel({ desktop: true, status: older })
  assert.match(html, /Nessie Desktop companion/)
  assert.match(html, /Start computer/)
  assert.doesNotMatch(html, /Open Nessie Computer/)
})
