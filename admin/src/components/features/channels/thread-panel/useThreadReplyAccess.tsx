import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChannelRecord, ThreadMessageRecord } from '../../../../lib/api-client'

const restricted = (message: string) => ({
  canReply: false,
  notice: <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">{message}</div>,
})

/** The channel copy, text entry and drag target all send the same reply. */
export const useThreadReplyAccess = (
  channel: ChannelRecord | null,
  root: ThreadMessageRecord | null,
  postingNotice?: ReactNode,
) => {
  const { t } = useTranslation('channels')
  if (!channel || !root) return { canReply: false, notice: null }
  if (root.rootMessageId) return restricted(t('userInfo.conversationUnavailable'))
  if (root.deletedAt) return restricted(t('thread.deletedReply'))
  if (root.requiresConfirmation) return restricted(t('overhaul.confirmAnnouncement'))
  if (channel.scope === 'clients') return { canReply: false, notice: null }
  if (postingNotice) return { canReply: false, notice: postingNotice }
  if (channel.viewerCanPost === false || (channel.type !== 'dm' && channel.viewerIsMember === false)) {
    return restricted(t(channel.adminOnlyPosting ? 'overhaul.adminsReplyOnly' : 'overhaul.joinToReply'))
  }
  return { canReply: true, notice: null }
}
