import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { TriggerMetaFields } from '../src/components/features/triggers/TriggerMetaFields'
import { agentsForTriggerType } from '../src/components/features/triggers/trigger-holders'
import {
  getDefaultCreateState,
  getEditState,
  pinTriggerTarget,
  type TriggerFormState,
} from '../src/components/features/triggers/trigger-config'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../src/lib/api-client'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// The Triggers editor asks only what its doorway leaves open: opened from an
// agent's own Triggers panel or a workflow's page it is locked to that target,
// and where only one kind of target exists it never asks for the kind.

const CTO = { channelIds: ['room-1', 'room-2'], id: 'agent-cto', name: 'CTO', visibility: 'team' } as unknown as AgentRecord
const REVIEWER = { channelIds: ['room-2'], id: 'agent-reviewer', name: 'Reviewer', visibility: 'team' } as unknown as AgentRecord
const channels = [
  { id: 'room-1', label: 'leads' },
  { id: 'room-2', label: 'engineering' },
] as unknown as ChannelRecord[]
const installation = { id: 'install-1', workflowTemplateId: 'tpl' } as never

const draft = (overrides: Partial<TriggerFormState> = {}): TriggerFormState => ({
  ...getDefaultCreateState([CTO, REVIEWER], channels, []),
  ...overrides,
})

test('a locked agent overrides whatever an older draft under the same key picked', () => {
  const stale = draft({ agentId: REVIEWER.id, targetKind: 'workflow', workflowInstallationId: 'install-1' })
  const pinned = pinTriggerTarget(stale, { agentId: CTO.id, targetKind: 'agent' })
  assert.equal(pinned.targetKind, 'agent')
  assert.equal(pinned.agentId, CTO.id)
  assert.equal(pinned.workflowInstallationId, 'install-1', 'what the pin does not name is left alone')
})

test('a workflow pin drops an agent-only type, and a kind-only pin keeps the chosen agent', () => {
  const ticket = draft({ agentId: REVIEWER.id, triggerType: 'ticket_changed' })
  const workflow = pinTriggerTarget(ticket, { targetKind: 'workflow', workflowInstallationId: 'install-1' })
  assert.equal(workflow.triggerType, 'manual')
  assert.equal(workflow.workflowInstallationId, 'install-1')
  const agentOnly = pinTriggerTarget(ticket, { targetKind: 'agent' })
  assert.equal(agentOnly.agentId, REVIEWER.id)
  assert.equal(agentOnly.triggerType, 'ticket_changed')
})

test('a pin that changes nothing hands the same form back', () => {
  const form = draft({ agentId: CTO.id })
  assert.equal(pinTriggerTarget(form, { agentId: CTO.id, targetKind: 'agent' }), form)
  assert.equal(pinTriggerTarget(form, undefined), form)
})

type Fields = Parameters<typeof TriggerMetaFields>[0]

const render = (overrides: Partial<Fields>) => renderToStaticMarkup(
  <TriggerMetaFields
    agentChannels={channels}
    agents={[CTO, REVIEWER]}
    currentTriggerLabel="Manual"
    form={draft({ agentId: CTO.id })}
    mode="create"
    nameInputRef={{ current: null }}
    selectedAgent={CTO}
    setForm={() => {}}
    showTargetKind={false}
    templatesById={new Map()}
    workflowInstallations={[installation]}
    {...overrides}
  />,
)

test("opened from an agent's own panel, only the channel is asked", () => {
  const html = render({ targetLocked: true })
  assert.doesNotMatch(html, /id="trigger-agent"/)
  assert.doesNotMatch(html, /id="trigger-target-kind"/)
  assert.match(html, /id="trigger-channel"/)
  assert.match(html, /value="ticket_changed"/, 'an agent is still offered its agent-only types')
})

test("opened from a workflow's page, neither the kind nor the workflow is asked", () => {
  const html = render({ form: draft({ targetKind: 'workflow', workflowInstallationId: 'install-1' }), targetLocked: true })
  assert.doesNotMatch(html, /id="trigger-workflow-installation"/)
  assert.doesNotMatch(html, /id="trigger-target-kind"|id="trigger-channel"/)
  assert.doesNotMatch(html, /value="ticket_changed"/)
})

test('the target kind is asked only where both kinds are on offer', () => {
  assert.doesNotMatch(render({}), /id="trigger-target-kind"|Target kind/)
  assert.match(render({}), /id="trigger-agent"/, 'with one kind, which agent is still asked')
  const both = render({ showTargetKind: true })
  assert.match(both, /id="trigger-target-kind"/)
  assert.match(both, /id="trigger-agent"/)
})

test('a doorway that fixes the type asks which agent, and never restates the target kind', () => {
  const html = render({ typeLocked: true })
  assert.doesNotMatch(html, /type="radio"/)
  assert.doesNotMatch(html, /Target kind/)
  assert.match(html, /id="trigger-agent"/)
})

test('an unavailable saved channel never displays the first alternative as selected', () => {
  const trigger = { agentId: CTO.id, id: 'trigger-1', type: 'manual',
    targetChannelId: 'unlisted' } as AgentTriggerRecord
  const form = getEditState(trigger)
  assert.equal(form.targetChannelId, 'unlisted')
  const html = render({ mode: 'edit', form, trigger })
  assert.doesNotMatch(html, /unlisted/)
  assert.match(html, /<option(?=[^>]* disabled="")(?=[^>]* selected="")(?=[^>]* value="")[^>]*>/)
  const restored = render({ mode: 'edit', form, trigger,
    agentChannels: [...channels, { id: 'unlisted', label: 'schedule' } as ChannelRecord] })
  assert.match(restored, /<option(?=[^>]* selected="")(?=[^>]* value="unlisted")[^>]*>/)
})

test("an edit restates its saved target, except from that target's own panel", () => {
  const trigger = { agentId: CTO.id, id: 'trigger-1', type: 'manual' } as AgentTriggerRecord
  const page = render({ mode: 'edit', trigger })
  assert.match(page, />CTO</)
  assert.match(page, /id="trigger-channel"/)
  const panel = render({ mode: 'edit', targetLocked: true, trigger })
  assert.doesNotMatch(panel, />CTO</)
  assert.match(panel, /id="trigger-channel"/)
})

// The Personal Assistant holds triggers too, each its author's own in their own
// PA conversation — so never a ticket or document trigger, which start work in a
// project channel (server: `personalAssistantTriggerTypeRefusal`).
const PA = {
  agentKind: 'personal_assistant', channelIds: ['room-pa'], id: 'agent-pa', name: 'Personal Assistant',
  systemManaged: true, visibility: 'team',
} as unknown as AgentRecord

test('opened from the Personal Assistant\'s own panel, only the types it may hold are offered', () => {
  const html = render({ agents: [CTO, PA], form: draft({ agentId: PA.id }), selectedAgent: PA, targetLocked: true })
  assert.match(html, /value="webhook"/)
  assert.match(html, /value="scheduled"/)
  assert.doesNotMatch(html, /value="ticket_changed"|value="document_changed"/)
})

test('a ticket or document trigger never offers, or falls back to, the Personal Assistant', () => {
  assert.deepEqual(agentsForTriggerType([PA, CTO], 'ticket_changed').map((agent) => agent.id), [CTO.id])
  assert.deepEqual(agentsForTriggerType([PA, CTO], 'document_changed').map((agent) => agent.id), [CTO.id])
  assert.deepEqual(agentsForTriggerType([PA, CTO], 'webhook').map((agent) => agent.id), [PA.id, CTO.id])
})
