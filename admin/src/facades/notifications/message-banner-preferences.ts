import { shouldSuppressPushForPreferences } from '@nessie/schemas'

/**
 * Whether Settings › Notifications silences the banner and the desktop
 * notification for one new message in the open app.
 *
 * The same rule the worker applies to the push, from `@nessie/schemas`: a
 * message is judged under Mentions when its frame names the signed-in person
 * among the people it alerts as mentioned (`mentionUserIds`, resolved by the
 * message's writer — never read out of its text here), and under Channel
 * messages otherwise. An announcement is judged as the push judges it, under a
 * kind no switch turns off. Quiet hours, Focus and "notifications off" apply to
 * all three.
 * A frame from an older publisher names nobody and reads as an ordinary
 * message.
 *
 * Only the interruption is decided here; unread counts and cache refreshes
 * run before this is asked (`useMessageNotifications`).
 */
export const shouldSuppressMessageForPreferences = (input: {
  currentUserId: string
  isAnnouncement?: boolean
  mentionUserIds?: readonly string[]
  now: Date
  preferences: unknown
}): boolean => {
  const mentioned = input.currentUserId.length > 0
    && (input.mentionUserIds ?? []).includes(input.currentUserId)
  return shouldSuppressPushForPreferences(
    input.preferences,
    input.now,
    input.isAnnouncement ? 'announcements' : mentioned ? 'mentions' : 'messages',
  )
}
