import type { AgentRecord, AgentTriggerRecord } from '../../../lib/api-client'
import type { TriggerFormState } from './trigger-config'

/**
 * Whose a trigger is, as the editor asks it (server: `trigger-visibility.ts`
 * in @nessie/team-admin, docs/standards/trigger-visibility.md). A private
 * trigger is its owner's alone and runs with their access; a team-wide one is
 * read by everybody who can use its agent and runs with the agent's own.
 */
export type TriggerVisibility = 'private' | 'team'

/** The types a person chooses it for; every other type is one or the other by what it does. */
const CHOICE_TYPES: readonly AgentTriggerRecord['type'][] = ['manual', 'scheduled', 'interval', 'webhook', 'event']

/** What a new trigger is before the person says: a schedule is theirs, anything woken from outside the team's. */
export const defaultTriggerVisibility = (type: AgentTriggerRecord['type']): TriggerVisibility =>
  type === 'scheduled' || type === 'interval' ? 'private' : 'team'

/**
 * Whether the editor asks. Not on the Personal Assistant or a private agent,
 * whose triggers are always private; not for a workflow's, a catalogue
 * event's, an email trigger's or a Sentry webhook's, which the server decides.
 */
export const triggerVisibilityIsChosen = (
  form: TriggerFormState,
  agent: Pick<AgentRecord, 'agentKind' | 'visibility'> | undefined,
  savedTrigger?: Pick<AgentTriggerRecord, 'config'>,
): boolean => {
  if (form.targetKind !== 'agent' || !agent) return false
  if (agent.agentKind === 'personal_assistant' || agent.visibility === 'private') return false
  if (!CHOICE_TYPES.includes(form.triggerType)) return false
  if (form.triggerType === 'event') return !form.email && form.internalEvent?.event === 'open'
  if (form.triggerType === 'webhook'
    && (form.webhook?.source === 'untrusted' || savedTrigger?.config?.untrustedInput != null)) return false
  return !(form.triggerType === 'webhook' && (savedTrigger
    ? savedTrigger.config?.sentry != null || savedTrigger.config?.repositorySource != null
    : form.webhook?.source === 'sentry' || form.webhook?.source === 'repository'))
}

/** The choice the form shows and posts: what the person picked, else the default for its type. */
export const formTriggerVisibility = (form: TriggerFormState): TriggerVisibility =>
  form.visibility ?? defaultTriggerVisibility(form.triggerType)

export const isPrivateWebhookConversion = (
  trigger: Pick<AgentTriggerRecord, 'type' | 'visibility' | 'config'> | undefined,
  visibility: TriggerVisibility | undefined,
): boolean => trigger?.type === 'webhook' && trigger.visibility === 'team'
  && trigger.config?.sentry == null && visibility === 'private'
