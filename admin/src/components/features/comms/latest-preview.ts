import type { TFunction } from 'i18next'
import type { CommsLatestMessage } from '@nessie/schemas'

/**
 * A list row's one line for the latest message in the reader's language: its
 * words, or — for a message that carried only a file — what it carried,
 * "(Photo)", "(Voice message)". The server's `preview` already says the
 * latter in English; a row that renders through this says it in the reader's.
 */
export const latestMessagePreview = (t: TFunction<'comms'>, latest: CommsLatestMessage): string =>
  latest.attachment
    ? t('queue.attachmentPreview', { label: t(`attachments.${latest.attachment}`) })
    : latest.preview
