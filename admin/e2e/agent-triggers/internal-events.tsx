import { ApiClientError } from '@nessie/client-core'
import {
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
const T0 = '2026-09-28T09:00:00.000Z'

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

/** The finance event joins the catalogue with its form, and its words join the triggers catalogue. */
export const registerFinanceFixture = (): void => {
  registerInternalEventFixture(FINANCE, { form: FinanceResearchForm })
  for (const language of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    i18n.addResourceBundle(language, 'triggers', { internalEvents: { finance: { research_requested: FINANCE_WORDS } } }, true, true)
  }
}

/** What the create stub answers for a finance trigger with no instructions: the server's own refusal. */
export const refuseFinanceCreate = (body: { config?: Record<string, unknown>; type?: string }): void => {
  if (body.type !== 'event' || body.config?.['event'] !== FINANCE.name || body.config['instructions']) return
  const refusal = { path: 'instructions', reason: 'Required' }
  throw new ApiClientError(`${refusal.path}: ${refusal.reason}`, 'TRIGGER_CONFIG_REFUSED', 400, { refusals: [refusal] })
}

const financeTrigger = (agentId: string, channelId: string) => ({
  agentId,
  config: { event: FINANCE.name, instructions: { general: 'Research the question and cite the ledger for every figure.' } },
  createdAt: T0, description: 'Answers the finance team’s research requests.', enabled: true, id: FINANCE_TRIGGER,
  lastFiredAt: '2026-09-28T11:00:00.000Z', name: 'Finance research', status: 'active', targetChannelId: channelId,
  type: 'event', updatedAt: T0,
}) as unknown as AgentTriggerRecord

const delivery = (n: number, status: string, outcome: string, skipReason?: string) => ({
  createdAt: `2026-09-28T1${n}:00:00.000Z`, id: `60000000-0000-4000-8000-00000000007${n}`,
  payload: {
    event: FINANCE.name, subjectKey: FINANCE_REQUEST, summary: { requestId: FINANCE_REQUEST, correlationId: 'fin-q3' },
    outcome, ...(skipReason ? { skipReason } : { threadId: '60000000-0000-4000-8000-000000000080' }),
  },
  source: 'internal_event', status, triggerId: FINANCE_TRIGGER,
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

/** The stubbed reads of the finance trigger's page, or undefined for any other path. */
export const internalEventGet = (url: URL): unknown => {
  if (url.pathname === `/api/triggers/${FINANCE_TRIGGER}/history`) return financeHistory
  return undefined
}

export const InternalEventDetailScenario = ({
  agents,
  channels,
}: {
  agents: AgentRecord[]
  channels: ChannelRecord[]
}) => (
  <div className="p-6">
    <TriggerDetail
      registry={{
        agentsById: new Map(agents.map((agent) => [agent.id, agent])),
        channelsById: new Map(channels.map((channel) => [channel.id, channel])),
        workflowInstallationsById: new Map(),
        workflowTemplatesById: new Map(),
      }}
      trigger={financeTrigger(agents[0]!.id, channels.find((channel) => channel.visibility === 'public')!.id)}
    />
  </div>
)
