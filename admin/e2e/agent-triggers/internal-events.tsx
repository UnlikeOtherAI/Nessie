import { ApiClientError } from '@nessie/client-core'
import {
  defineInternalEvent,
  FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE,
  registerInternalEventFixture,
} from '@nessie/schemas'

import { TriggerDetail } from '../../src/components/features/triggers/TriggerDetail'
import type { InternalEventFormProps } from '../../src/components/features/triggers/internal-event-forms'
import {
  InternalEventInstructionsField,
  instructionsOf,
  withInstructions,
} from '../../src/components/features/triggers/internal-event-forms/InternalEventInstructionsField'
import i18n from '../../src/i18n/i18n'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../src/lib/api-client'

/**
 * The internal-event half of the agent-triggers fixture
 * (docs/standards/internal-events.md → "The admin"): the finance example —
 * never shipped — registered as a feature would register it, with its one
 * small form, so the real Triggers editor offers it by label under "What
 * happens", and its trigger's page reads each of its deliveries in words.
 * Built only into the preview bundle `NESSIE_AGENT_TRIGGERS_E2E_FIXTURE`
 * enables, so none of it reaches a production bundle.
 */

export const FINANCE_TRIGGER = '60000000-0000-4000-8000-000000000060'
const FINANCE_REQUEST = '60000000-0000-4000-8000-000000000061'
const SUPPLIER_TRIGGER = '60000000-0000-4000-8000-000000000062'
const SUPPLIER_KEY = '60000000-0000-4000-8000-000000000063'
const T0 = '2026-09-28T09:00:00.000Z'

/**
 * A supplier's message to the finance team: written outside the workspace,
 * so untrusted, and bounded to a few wakes per supplier — the page's wake
 * limit and its `wake_limit` skip.
 */
const SUPPLIER = defineInternalEvent({
  ...FINANCE,
  name: 'finance.supplier_message',
  labelKey: 'internalEvents.finance.supplier_message.label',
  descriptionKey: 'internalEvents.finance.supplier_message.description',
  description: 'Wakes the agent for every message a supplier sends the finance team.',
  purpose: 'finance.supplier_message',
  subjectNoun: 'supplier',
  trust: 'untrusted',
  toolCategories: { knowledge: 'safe_only' },
  subjectWakeLimits: { perHour: 12, perDay: 40 },
  result: null,
  skipReasons: {},
})

/** The finance event's own form: only its standing instructions. */
export const FinanceResearchForm = ({ errors, onChange, values }: InternalEventFormProps) => (
  <InternalEventInstructionsField
    error={errors['instructions']}
    id="finance-research-instructions"
    onChange={(general) => onChange(withInstructions(values, general))}
    value={instructionsOf(values)}
  />
)

const FINANCE_WORDS = {
  label: 'Finance asks for research',
  description: 'Wakes the agent for every research request the finance team sends, in that request’s own thread.',
  subject: 'request',
}

const SUPPLIER_WORDS = {
  label: 'A supplier writes to finance',
  description: 'Wakes the agent for every message a supplier sends the finance team, in that supplier’s own thread.',
  subject: 'supplier',
}

/**
 * The finance event joins the catalogue with its form, and its words join the
 * triggers catalogue; with `supplier`, the untrusted supplier example joins it
 * too (its page only — the picker's assertions name the finance one alone).
 */
export const registerFinanceFixture = ({ supplier = false }: { supplier?: boolean } = {}): void => {
  registerInternalEventFixture(FINANCE, { form: FinanceResearchForm })
  if (supplier) registerInternalEventFixture(SUPPLIER)
  const finance = { research_requested: FINANCE_WORDS, ...(supplier ? { supplier_message: SUPPLIER_WORDS } : {}) }
  for (const language of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    i18n.addResourceBundle(language, 'triggers', { internalEvents: { finance } }, true, true)
  }
}

/** What the create stub answers for a finance trigger with no instructions: the server's own refusal. */
export const refuseFinanceCreate = (body: { config?: Record<string, unknown>; type?: string }): void => {
  if (body.type !== 'event' || body.config?.['event'] !== FINANCE.name || body.config['instructions']) return
  const refusal = { path: 'instructions', reason: 'Required' }
  throw new ApiClientError(`${refusal.path}: ${refusal.reason}`, 'TRIGGER_CONFIG_REFUSED', 400, { refusals: [refusal] })
}

const eventTrigger = (which: 'finance' | 'supplier', agentId: string, channelId: string) => ({
  agentId,
  config: which === 'finance'
    ? { event: FINANCE.name, instructions: { general: 'Research the question and cite the ledger for every figure.' } }
    : { event: SUPPLIER.name, instructions: { general: 'Answer what you can from the ledger; hand the rest to Jana.' } },
  createdAt: T0,
  description: which === 'finance' ? 'Answers the finance team’s research requests.' : 'Answers suppliers’ questions.',
  enabled: true, id: which === 'finance' ? FINANCE_TRIGGER : SUPPLIER_TRIGGER,
  // Its last delivered fire: a skip does not fire the trigger.
  lastFiredAt: which === 'finance' ? '2026-09-28T13:00:00.000Z' : '2026-09-28T12:00:00.000Z',
  name: which === 'finance' ? 'Finance research' : 'Supplier messages',
  status: 'active', targetChannelId: channelId, type: 'event', updatedAt: T0,
}) as unknown as AgentTriggerRecord

const delivery = (n: number, status: string, outcome: string, skipReason?: string, which = 'finance') => ({
  createdAt: `2026-09-28T1${n}:00:00.000Z`, id: `60000000-0000-4000-8000-0000000000${which === 'finance' ? 7 : 9}${n}`,
  payload: which === 'finance'
    ? {
        event: FINANCE.name, subjectKey: FINANCE_REQUEST, summary: { requestId: FINANCE_REQUEST, correlationId: 'fin-q3' },
        outcome, ...(skipReason ? { skipReason } : { threadId: '60000000-0000-4000-8000-000000000080' }),
      }
    : {
        event: SUPPLIER.name, subjectKey: SUPPLIER_KEY, summary: { requestId: SUPPLIER_KEY, correlationId: 'sup-acme' },
        outcome, ...(skipReason ? { skipReason } : { threadId: '60000000-0000-4000-8000-000000000081' }),
      },
  source: 'internal_event', status, triggerId: which === 'finance' ? FINANCE_TRIGGER : SUPPLIER_TRIGGER,
  ...(skipReason ? { errorMessage: skipReason } : {}),
})

/** Its deliveries, newest first: a stop for a lost channel, a withdrawn request, a fold, a pend, a start. */
export const financeHistory = [
  delivery(5, 'skipped', 'skipped', 'agent_channel_access_lost'),
  delivery(4, 'skipped', 'skipped', 'request_withdrawn'),
  delivery(3, 'delivered', 'folded'),
  delivery(2, 'delivered', 'pended'),
  delivery(1, 'delivered', 'started'),
]

/** A supplier who kept writing: past the hour's limit a message wakes nothing. */
const supplierHistory = [
  delivery(3, 'skipped', 'skipped', 'wake_limit', 'supplier'),
  delivery(2, 'delivered', 'folded', undefined, 'supplier'),
  delivery(1, 'delivered', 'started', undefined, 'supplier'),
]

const clientsEndpoint = (id: string, provider: 'facebook' | 'instagram', label: string, canManageAgents: boolean) => ({
  id, label, provider, address: provider === 'facebook' ? 'facebook.com/harbourbooks' : '@harbourbooks',
  teamId: '60000000-0000-4000-8000-0000000000a0', mailboxConnectionId: null, status: 'active',
  canRead: true, canReply: true, canSync: true, canManage: canManageAgents, historyComplete: true,
  historyTruncated: false, activatedAt: T0, health: 'healthy', syncHealthCode: 'healthy',
  lastSyncAttemptAt: T0, lastSyncedAt: T0, repliesEnabled: true, canDisconnect: canManageAgents, canManageAgents,
  connection: { status: 'active', lastVerifiedAt: T0 }, roomChannelId: null,
})

/**
 * The Clients channels the viewer sees, for the shipped `clients.customer_message`
 * form: one they manage, one they only answer on — which the form does not offer.
 */
const clientsEndpoints = {
  endpoints: [
    clientsEndpoint('60000000-0000-4000-8000-0000000000a1', 'facebook', 'Harbour Books', true),
    clientsEndpoint('60000000-0000-4000-8000-0000000000a2', 'instagram', 'Harbour Books Café', false),
  ],
  availableMailboxes: [],
}

/** The stubbed reads of the example triggers' pages, or undefined for any other path. */
export const internalEventGet = (url: URL): unknown => {
  if (url.pathname === `/api/triggers/${FINANCE_TRIGGER}/history`) return financeHistory
  if (url.pathname === `/api/triggers/${SUPPLIER_TRIGGER}/history`) return supplierHistory
  if (url.pathname === '/api/comms/endpoints') return clientsEndpoints
  return undefined
}

export const InternalEventDetailScenario = ({
  agents,
  channels,
  which = 'finance',
}: {
  agents: AgentRecord[]
  channels: ChannelRecord[]
  which?: 'finance' | 'supplier'
}) => (
  <div className="p-6">
    <TriggerDetail
      registry={{
        agentsById: new Map(agents.map((agent) => [agent.id, agent])),
        channelsById: new Map(channels.map((channel) => [channel.id, channel])),
        workflowInstallationsById: new Map(),
        workflowTemplatesById: new Map(),
      }}
      trigger={eventTrigger(which, agents[0]!.id, channels.find((channel) => channel.visibility === 'public')!.id)}
    />
  </div>
)
