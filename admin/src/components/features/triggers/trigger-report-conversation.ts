import type { TriggerConversationChoice } from '@nessie/schemas'

import type { TriggerFormState } from './trigger-config'

/**
 * Where a new trigger reports in an agent's DM with one person
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors). A
 * standing trigger — a repeating schedule, an interval, an event or a webhook
 * — reports into a conversation of its own there, so its updates do not run
 * through a chat; set up from inside a conversation, it may post there
 * instead. Anything else reports at its target as it always has.
 *
 * The server decides (`placeTriggerConversation`); this mirrors its list of
 * standing kinds only to say so in the editor and to send the choice.
 */
export type TriggerReportPlacement = {
  /** The editor says the updates get a conversation of their own. */
  ownConversation: boolean
  /** It also offers "Post in this conversation instead": opened from one that is not General. */
  hereOffered: boolean
}

const NOWHERE: TriggerReportPlacement = { hereOffered: false, ownConversation: false }

export const triggerReportPlacement = (input: {
  /** An internal event's thread rule, when the event is from the catalogue; null for an open event name. */
  catalogueThreads: string | null
  form: Pick<TriggerFormState, 'scheduleMode' | 'targetKind' | 'triggerType' | 'webhook'>
  isEmail: boolean
  mode: 'create' | 'edit'
  /** The thread the editor was opened from, if any. */
  openedInThreadId: string | undefined
  targetChannel: { defaultThreadId: string; id: string; isGroupDm?: boolean | undefined; type: string } | undefined
  /** The room the editor was opened from, if any. */
  openedInChannelId: string | undefined
}): TriggerReportPlacement => {
  const { form, targetChannel } = input
  if (input.mode !== 'create' || form.targetKind !== 'agent') return NOWHERE
  if (!targetChannel || targetChannel.type !== 'dm' || targetChannel.isGroupDm) return NOWHERE
  const standing = (form.triggerType === 'scheduled' && form.scheduleMode === 'cron')
    || form.triggerType === 'interval'
    || (form.triggerType === 'event' && !input.isEmail
      && (input.catalogueThreads === null || input.catalogueThreads === 'fixed'))
    || (form.triggerType === 'webhook' && form.webhook?.source !== 'untrusted')
  if (!standing) return NOWHERE
  const hereOffered = input.openedInThreadId !== undefined
    && input.openedInChannelId === targetChannel.id
    && input.openedInThreadId !== targetChannel.defaultThreadId
  return { hereOffered, ownConversation: true }
}

/**
 * What a create sends: `here` when the person ticked "Post in this
 * conversation instead", else `own`; nothing where the choice does not apply.
 * `own` is sent even beside a named thread, which the server would otherwise
 * read as "here".
 */
export const triggerConversationChoice = (
  placement: TriggerReportPlacement,
  postHere: boolean,
): TriggerConversationChoice | undefined =>
  !placement.ownConversation ? undefined : placement.hereOffered && postHere ? 'here' : 'own'
