import type { TFunction } from 'i18next'
import type { CommsLatestMessage } from '@nessie/schemas'

/**
 * A list row's one line for the latest message: its words, or — for a message
 * that carried only a file — what it carried, in the reader's language:
 * "(Photo)", "(Voice message)". The Inbox and the Dashboard queue both say it.
 */
export const latestMessagePreview = (t: TFunction<'comms'>, latest: CommsLatestMessage): string =>
  latest.preview || (latest.attachment
    ? t('queue.attachmentPreview', { label: t(`attachments.${latest.attachment}`) })
    : '')
