import type { StandingPolicyActor } from '@nessie/executor-manage'
import type {
  AgentTriggerRecord, AgentTriggerStatus, AuthorizedActionContext, ScheduledTriggerLaunchOrigin, UoaSessionIdentity,
} from '@nessie/schemas'
import type { StandingPolicyTriggerEditEffect } from './standing-policy-trigger-edit.js'
import type { TriggerVisibility } from './trigger-visibility.js'

/** What an edit of a trigger asks for, who asks, and what it answers: shared by every type's edit. */

/**
 * An updated trigger, and what the edit did to the standing machine access a
 * ticket trigger holds, for the door that saved it to say.
 */
export type AgentTriggerUpdateResult = AgentTriggerRecord & { machineAccess?: StandingPolicyTriggerEditEffect }

/**
 * Who is saving: the actor, for the machine-access transitions an edit can
 * cause, and the editor, for the checks that ask what that person may read (a
 * document trigger's space).
 */
export type AgentTriggerWriteOptions = { actor?: StandingPolicyActor; editor?: AgentTriggerEditor;
  actorContext?: AuthorizedActionContext
  /** The editor's live session, for a save that changes whose the trigger is (`changeTriggerVisibility`). */
  launchOrigin?: ScheduledTriggerLaunchOrigin }

export type AgentTriggerUpdateInput = {
  webhookSigningSecret?: string
  config?: Record<string, unknown>
  description?: string | null
  enabled?: boolean
  name?: string | null
  nextRunAt?: string | null
  status?: AgentTriggerStatus
  targetChannelId?: string | null
  targetThreadId?: string | null
  visibility?: TriggerVisibility
}

/** Who is editing, for the checks that ask what that person may read. */
export type AgentTriggerEditor = { userId: string; uoaIdentity?: UoaSessionIdentity }
