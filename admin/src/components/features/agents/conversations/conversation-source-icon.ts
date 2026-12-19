import type { ConversationSourceRecord } from '@nessie/schemas'
import type { IconName } from '../../../primitives/icons'

/**
 * One mark per kind of source, wherever a source is drawn: an Ongoing row and
 * a conversation's Triggers tab. `manual` is a trigger somebody runs by hand.
 */
export const CONVERSATION_SOURCE_ICONS: Record<ConversationSourceRecord['kind'], IconName> = {
  schedule: 'calendarClock',
  event: 'zap',
  project: 'ticket',
  workflow: 'automations',
  crm_watches: 'eye',
  newsletter_subscribers: 'newsletter',
  manual: 'play',
}
