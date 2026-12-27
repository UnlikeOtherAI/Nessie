import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import type { DeepCrmAgentToolsResponse } from '@nessie/schemas'

import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { ToolPicker } from '../src/components/features/agents/designer/ToolPicker.js'
import {
  drawnToolState, releaseConfirmedDeepCrm, remainingDeepCrmTools, toolAccessChanges,
} from '../src/components/features/agents/tool-access-save.js'
import {
  groupSwitchChanges,
  groupSwitchState,
} from '../src/components/features/agents/designer/ToolGroupSwitch.js'
import {
  deepCrmToolSections,
  deepCrmToolState,
  designerConnectorOptions,
  withDeepCrmSections,
  type DesignerToolGroup,
} from '../src/facades/designer/tool-catalog.js'
import type { McpToolRegistryRecord } from '../src/facades/tool-grants/hooks.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

/**
 * Verification case 33 (docs/plans/2026-09-28-deepcrm-agent-tools/
 * waves-and-verification.md): DeepCRM in the agent's tool picker — a section
 * per team, DeepCRM's own groups inside it with counts, a group switch that
 * draws `mixed` rather than rounding it and turns a mixed group on, search
 * opening only the groups that match, and a member's group switch moving the
 * standard rows only, saying so.
 */

const TEAM_A = '11111111-1111-4111-8111-111111111111'
const TEAM_B = '22222222-2222-4222-8222-222222222222'
const id = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`

const tool = (
  n: number,
  name: string,
  access: 'standard' | 'explicit',
  enabled: boolean,
  stale = false,
) => ({
  access,
  description: `DeepCRM's own words for ${name}.`,
  enabled,
  exposedName: `mcp_${name}`,
  name,
  registryEntryId: id(n),
  stale,
})

const team = (teamId: string, teamName: string, offset = 0) => ({
  counts: { enabled: 3, explicit: 3, tools: 6 },
  groups: [
    // Out of order on the wire: the picker orders by DeepCRM's `order`.
    {
      counts: { enabled: 2, tools: 3 },
      id: 'records',
      label: 'Records',
      order: 2,
      tools: [
        tool(offset + 1, 'crm_record_get', 'standard', true),
        tool(offset + 2, 'crm_record_update', 'standard', true),
        tool(offset + 3, 'crm_record_delete', 'explicit', false),
      ],
    },
    {
      counts: { enabled: 1, tools: 3 },
      id: 'schema',
      label: 'Schema',
      order: 1,
      tools: [
        tool(offset + 4, 'crm_schema_get', 'standard', false),
        tool(offset + 5, 'crm_pipeline_define', 'explicit', true),
        tool(offset + 6, 'crm_attribute_archive', 'explicit', false, true),
      ],
    },
  ],
  instanceId: `bbbbbbbb-bbbb-4bbb-8bbb-${teamId.slice(-12)}`,
  lastSyncedAt: '2026-09-29T08:00:00.000Z',
  teamId,
  teamName,
})

const response = (viewerCanGrant: boolean, teams = [team(TEAM_A, 'Sales')]): DeepCrmAgentToolsResponse => ({
  agentId: id(99),
  agentKind: 'shared',
  teams,
  viewerCanEdit: true,
  viewerCanGrant,
})

test('a retired row in a stale catalogue never enters the next save, even with another team’s same-named row', () => {
  const { groups } = deepCrmToolSections(response(true, [team(TEAM_A, 'Sales'), team(TEAM_B, 'Support', 10)]))
  const kept = remainingDeepCrmTools(groups, new Set([id(3)]))
  assert.deepEqual(kept.map(section => section.tools.length), [5, 6])
  assert.deepEqual(kept.map(section => section.subgroups?.map(group => group.tools.length)), [[3, 2], [3, 3]])
  const options = { deepCrm: kept.flatMap(section => section.tools), tools: [] }
  const have = { deepCrm: {}, tools: {} }
  assert.equal(toolAccessChanges(options, { ...have, deepCrm: { [id(3)]: true } }, have), null)
  const next = toolAccessChanges(options, { ...have, deepCrm: { [id(3)]: true, [id(13)]: true } }, have)
  assert.deepEqual(next?.deepCrmExplicit.map(change => change.registryEntryId), [id(13)])
})

test('one section per team: "DeepCRM" alone, "DeepCRM · <team>" beside another', () => {
  const one = deepCrmToolSections(response(true))
  assert.deepEqual(one.groups.map((group) => group.name), ['DeepCRM'])
  assert.equal(one.options.length, 6)

  const two = deepCrmToolSections(response(true, [team(TEAM_A, 'Sales'), team(TEAM_B, 'Support', 10)]))
  assert.deepEqual(two.groups.map((group) => group.name), ['DeepCRM · Sales', 'DeepCRM · Support'])
  assert.equal(two.options.length, 12)
})

test("DeepCRM's groups come in DeepCRM's order, tools in the order DeepCRM lists them", () => {
  const [section] = deepCrmToolSections(response(true)).groups
  assert.deepEqual(section!.subgroups!.map((group) => group.name), ['Schema', 'Records'])
  assert.deepEqual(
    section!.subgroups![1]!.tools.map((option) => option.label),
    ['crm_record_get', 'crm_record_update', 'crm_record_delete'],
  )
  assert.equal(section!.subgroups![1]!.tools[0]!.code, 'mcp_crm_record_get')
})

test("a row's state is the server's verdict, never the policy: a stale grant reads off", () => {
  const { options } = deepCrmToolSections(response(true))
  const state = { ...{ [id(6)]: true }, ...deepCrmToolState(options) }
  assert.equal(state[id(6)], false, 'the stale explicit row is off although the policy says true')
  assert.equal(state[id(5)], true)
  assert.equal(deepCrmToolState(options, { [id(3)]: true })[id(3)], true, 'an edit overrides the verdict')
})

test('a confirmed edit yields to the next catalogue without losing a queued reversal', () => {
  const { options } = deepCrmToolSections(response(true))
  const confirmed = options.filter(tool => tool.key === id(5))
  const saved = { tools: { [id(5)]: true }, deepCrm: { [id(5)]: true } }
  const have = releaseConfirmedDeepCrm(confirmed, saved)
  const queued = releaseConfirmedDeepCrm(confirmed, { ...saved, deepCrm: { [id(5)]: false } })
  assert.deepEqual(have.deepCrm, {})
  assert.equal(queued.deepCrm[id(5)], false)
  assert.deepEqual(toolAccessChanges({ tools: [], deepCrm: options }, queued, have)?.deepCrmExplicit
    .map(row => [row.registryEntryId, row.enabled]), [[id(5), false]])
  const changed = { tools: [], deepCrm: confirmed.map(tool => ({ ...tool, defaultEnabled: false })) }
  assert.equal(drawnToolState(changed, have)[id(5)], false)
  assert.equal(toolAccessChanges(changed, have, have), null)
  assert.deepEqual(toolAccessChanges(changed, saved, have)?.deepCrmExplicit
    .map(row => [row.registryEntryId, row.enabled]), [[id(5), true]])
})

test('explicit rows are locked for a viewer who may not grant; standard rows never are', () => {
  const member = deepCrmToolSections(response(false)).options
  assert.deepEqual(member.filter((option) => option.locked).map((option) => option.label),
    ['crm_pipeline_define', 'crm_attribute_archive', 'crm_record_delete'])
  assert.ok(deepCrmToolSections(response(true)).options.every((option) => !option.locked))
})

test('the sections sit after the builtins and before Connected apps', () => {
  const builtins: DesignerToolGroup[] = [
    { name: 'Conversation', tools: [] },
    { name: 'Connected apps', tools: [] },
    { name: 'Other', tools: [] },
  ]
  const placed = withDeepCrmSections(builtins, deepCrmToolSections(response(true)).groups)
  assert.deepEqual(placed.map((group) => group.name), ['Conversation', 'DeepCRM', 'Connected apps', 'Other'])
  assert.deepEqual(
    withDeepCrmSections([{ name: 'Conversation', tools: [] }], deepCrmToolSections(response(true)).groups)
      .map((group) => group.name),
    ['Conversation', 'DeepCRM'],
  )
})

test('DeepCRM rows leave Connected apps', () => {
  const row = (managedProductSlug: string | null): McpToolRegistryRecord => ({
    bundleId: null, builtin: false, createdAt: '', createdBy: '', description: '', enabled: true,
    grants: [], id: `row-${managedProductSlug}`, inputSchema: {}, label: 'x', managedProductSlug,
    mcpInstanceId: null, organizationId: null, outputSchema: null, policyKey: '', requiresExplicitGrant: false,
    scopeKey: 'team:t', source: 'mcp', status: 'active', tags: [], toolId: 'x', transport: 'mcp',
    transportConfig: {}, updatedAt: '', version: '1',
  } as unknown as McpToolRegistryRecord)
  assert.deepEqual(
    designerConnectorOptions([row('deep-crm'), row(null)]).map((option) => option.key),
    ['row-null'],
  )
})

test('the group switch reads all, none or mixed — and pressing mixed turns the group on', () => {
  const [section] = deepCrmToolSections(response(true)).groups
  const [schema, records] = section!.subgroups!
  const state = deepCrmToolState(section!.tools)
  assert.equal(groupSwitchState(records!.tools, state), 'mixed')
  assert.equal(groupSwitchState(records!.tools, { ...state, [id(3)]: true }), true)
  assert.equal(groupSwitchState(schema!.tools, { [id(4)]: false, [id(5)]: false, [id(6)]: false }), false)

  // Mixed → every row on; all on → every row off.
  assert.deepEqual(groupSwitchChanges(records!.tools, state), [{ enabled: true, key: id(3) }])
  const allOn = { ...state, [id(3)]: true }
  assert.deepEqual(
    groupSwitchChanges(records!.tools, allOn).map((change) => change.enabled),
    [false, false, false],
  )
})

test("a member's group switch moves the standard rows only", () => {
  const [section] = deepCrmToolSections(response(false)).groups
  const records = section!.subgroups![1]!
  const state = deepCrmToolState(section!.tools)
  // Both standard rows are already on, so the press turns them off and leaves
  // the owner's verdict on crm_record_delete alone.
  assert.deepEqual(groupSwitchChanges(records.tools, state), [
    { enabled: false, key: id(1) },
    { enabled: false, key: id(2) },
  ])
})

// ─── Rendered ───────────────────────────────────────────────────────────────

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/admin/agents/a?tab=access',
})
dom.window.HTMLElement.prototype.scrollIntoView = () => undefined
const { createRoot } = await import('react-dom/client')

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  MouseEvent: dom.window.MouseEvent,
  navigator: dom.window.navigator,
  window: dom.window,
}

type Mounted = {
  container: HTMLElement
  cleanup: () => Promise<void>
  click: (element: Element) => Promise<void>
  toggles: { enabled: boolean; key: string }[]
  type: (value: string) => Promise<void>
}

const mount = async (viewerCanGrant: boolean, hash = ''): Promise<Mounted> => {
  const previousGlobals = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  dom.window.location.hash = hash
  const sections = deepCrmToolSections(response(viewerCanGrant))
  const toggles: { enabled: boolean; key: string }[] = []
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await React.act(async () => {
    root.render(createElement(ToolPicker, {
      groups: sections.groups,
      onToggle: (key: string, enabled: boolean) => toggles.push({ enabled, key }),
      query: { isError: false, isLoading: false, refetch: () => undefined },
      toolState: deepCrmToolState(sections.options),
    }))
  })
  const click = async (element: Element) => {
    await React.act(async () => {
      element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    })
  }
  // React may watch a field through its legacy path in JSDOM (it probes the
  // IE-only attachEvent), so the change is sent on both paths, focus first.
  const type = async (value: string) => {
    const input = container.querySelector('input[type="search"]') as HTMLInputElement
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    const realm = Object.prototype as { attachEvent?: unknown; detachEvent?: unknown }
    for (const name of ['attachEvent', 'detachEvent'] as const) {
      Object.defineProperty(realm, name, { configurable: true, value: () => undefined, writable: true })
    }
    try {
      await React.act(async () => {
        input.blur()
        input.focus()
        setValue.call(input, value)
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        input.dispatchEvent(new dom.window.KeyboardEvent('keyup', { bubbles: true }))
      })
    } finally {
      delete realm.attachEvent
      delete realm.detachEvent
    }
  }
  const cleanup = async () => {
    await React.act(async () => root.unmount())
    container.remove()
    dom.window.location.hash = ''
    for (const [key, descriptor] of previousGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
  return { cleanup, click, container, toggles, type }
}

const headerNamed = (container: HTMLElement, name: RegExp) =>
  [...container.querySelectorAll('button[aria-expanded]')].find((button) =>
    name.test(button.getAttribute('aria-label') ?? button.textContent ?? ''))

test('the section is closed at rest and counts every row: 3/6 enabled', () => {
  const html = renderToStaticMarkup(createElement(ToolPicker, {
    groups: deepCrmToolSections(response(true)).groups,
    onToggle: () => undefined,
    query: { isError: false, isLoading: false, refetch: () => undefined },
    toolState: deepCrmToolState(deepCrmToolSections(response(true)).options),
  }))
  assert.match(html, /DeepCRM/)
  assert.match(html, /3\/6 enabled/)
  assert.match(html, /as the person this agent acts for/)
  assert.doesNotMatch(html, /Records/, 'groups stay behind the closed section')
})

test('opening the section shows each group with its count and a mixed switch', async () => {
  const { cleanup, click, container } = await mount(true)
  try {
    await click(headerNamed(container, /^DeepCRM/)!)
    const records = headerNamed(container, /^Records/)!
    assert.equal(records.getAttribute('aria-label'), 'Records, 2/3 enabled')
    assert.equal(records.getAttribute('aria-expanded'), 'false', 'a group is closed until opened')
    // The section's own switch, then each group's.
    const groupSwitches = [...container.querySelectorAll('[role="switch"]')]
    assert.deepEqual(groupSwitches.map((control) => control.getAttribute('aria-checked')), ['mixed', 'mixed', 'mixed'])
    assert.deepEqual(
      groupSwitches.map((control) => control.getAttribute('aria-label')),
      ['Enable all DeepCRM tools', 'Enable all Schema tools', 'Enable all Records tools'],
    )
  } finally {
    await cleanup()
  }
})

test('pressing the section\'s switch moves every row of every group in it', async () => {
  const { cleanup, click, container, toggles } = await mount(true)
  try {
    const sectionSwitch = container.querySelector('[role="switch"]')!
    assert.equal(sectionSwitch.getAttribute('aria-label'), 'Enable all DeepCRM tools', 'drawn on the closed section')
    await click(sectionSwitch)
    assert.deepEqual(
      toggles.map((change) => [change.key, change.enabled]).sort(),
      [[id(3), true], [id(4), true], [id(6), true]].sort(),
    )
  } finally {
    await cleanup()
  }
})

test('pressing a mixed group switch turns the group on', async () => {
  const { cleanup, click, container, toggles } = await mount(true)
  try {
    await click(headerNamed(container, /^DeepCRM/)!)
    const recordsSwitch = [...container.querySelectorAll('[role="switch"]')][2]!
    await click(recordsSwitch)
    assert.deepEqual(toggles, [{ enabled: true, key: id(3) }])
  } finally {
    await cleanup()
  }
})

test('explicit rows say why they are off; a stale grant says DeepCRM changed it', async () => {
  const { cleanup, click, container } = await mount(true)
  try {
    await click(headerNamed(container, /^DeepCRM/)!)
    await click(headerNamed(container, /^Schema/)!)
    const stale = container.querySelector(`#agent-tool-${id(6)}`)!
    assert.match(stale.textContent ?? '', /DeepCRM changed this tool; grant it again\./)
    const staleSwitch = stale.querySelector('[role="switch"]')!
    assert.equal(staleSwitch.getAttribute('aria-checked'), 'false')
    assert.equal(staleSwitch.getAttribute('aria-describedby'), `agent-tool-${id(6)}-caption`)
    assert.equal((staleSwitch as HTMLButtonElement).disabled, false, 'an owner presses it to grant again')
    const granted = container.querySelector(`#agent-tool-${id(5)}`)!
    assert.doesNotMatch(granted.textContent ?? '', /owner grants/, 'a row that is on says nothing extra')
    assert.match(granted.textContent ?? '', /mcp_crm_pipeline_define/)
  } finally {
    await cleanup()
  }
})

test('a member sees explicit rows disabled and the group says owners and admins switch them', async () => {
  const { cleanup, click, container, toggles } = await mount(false)
  try {
    await click(headerNamed(container, /^DeepCRM/)!)
    assert.match(container.textContent ?? '', /Only an owner or admin switches the tool here that needs an owner’s or admin’s grant\./)
    assert.match(container.textContent ?? '', /Only an owner or admin switches the 2 tools here that need an owner’s or admin’s grant\./)
    await click(headerNamed(container, /^Records/)!)
    const deleteSwitch = container.querySelector(`#agent-tool-${id(3)} [role="switch"]`) as HTMLButtonElement
    assert.equal(deleteSwitch.disabled, true)
    assert.match(container.textContent ?? '', /Off until an owner or admin grants it\./)
    const recordsSwitch = [...container.querySelectorAll('[role="switch"]')][2]!
    assert.equal(recordsSwitch.getAttribute('aria-checked'), 'mixed')
    assert.equal(recordsSwitch.getAttribute('aria-label'), 'Disable the Records tools you can change')
    await click(recordsSwitch)
    assert.deepEqual(toggles, [{ enabled: false, key: id(1) }, { enabled: false, key: id(2) }])
  } finally {
    await cleanup()
  }
})

test('search opens only matches and both header counts describe the full group switches', async () => {
  const { cleanup, click, container, toggles, type } = await mount(true)
  try {
    await type('delete')
    const text = container.textContent ?? ''
    assert.match(text, /crm_record_delete/)
    assert.doesNotMatch(text, /crm_schema_get/)
    assert.match(text, /3\/6 enabled/)
    assert.equal(headerNamed(container, /^Schema/), undefined, 'a group with no match is not drawn')
    const records = headerNamed(container, /^Records/)!
    assert.equal(records.getAttribute('aria-expanded'), 'true')
    assert.equal(records.getAttribute('aria-label'), 'Records, 2/3 enabled')
    await click(container.querySelector('[role="switch"][aria-label="Enable all DeepCRM tools"]')!)
    assert.deepEqual(toggles.map(change => change.key).sort(), [id(3), id(4), id(6)])
  } finally {
    await cleanup()
  }
})

test('search results collapse independently and clearing restores groups hidden by the filter', async () => {
  const { cleanup, click, container, toggles, type } = await mount(true)
  try {
    const heading = (pattern: RegExp) => headerNamed(container, pattern)!
    await click(heading(/^DeepCRM/))
    await click(heading(/^Schema/))
    await type('delete')
    await click(heading(/^Records/))
    assert.equal(heading(/^Records/).getAttribute('aria-expanded'), 'false')
    assert.doesNotMatch(container.textContent ?? '', /crm_record_delete/)
    await click(heading(/^DeepCRM/))
    assert.equal(heading(/^DeepCRM/).getAttribute('aria-expanded'), 'false')
    await click(heading(/^DeepCRM/))
    assert.equal(heading(/^Records/).getAttribute('aria-expanded'), 'false')
    await type('record_get')
    assert.equal(heading(/^Records/).getAttribute('aria-expanded'), 'true')
    await type('no matching tool')
    assert.equal(headerNamed(container, /^DeepCRM/), undefined)
    await type('')
    assert.equal(heading(/^DeepCRM/).getAttribute('aria-expanded'), 'true')
    assert.equal(heading(/^Schema/).getAttribute('aria-expanded'), 'true')
    assert.equal(heading(/^Records/).getAttribute('aria-expanded'), 'false')
    assert.deepEqual(toggles, [])
  } finally {
    await cleanup()
  }
})

test('a link to #agent-tool-deep-crm opens the DeepCRM section on arrival', async () => {
  const { cleanup, container } = await mount(true, '#agent-tool-deep-crm')
  try {
    assert.equal(headerNamed(container, /^DeepCRM/)!.getAttribute('aria-expanded'), 'true')
    assert.ok(container.querySelector(`#agent-tool-deep-crm-${TEAM_A}`), 'the section carries its anchor')
  } finally {
    await cleanup()
  }
})
