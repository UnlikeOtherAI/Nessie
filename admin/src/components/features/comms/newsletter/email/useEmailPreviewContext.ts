import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  UiLanguageSchema,
  newsletterPreviewContext,
  type NewsletterRenderContext,
  type NewsletterSendContext,
} from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { useTeamAvatarRevision } from '../../../../../facades/team/hooks'
import { useTeamAvatarUrl } from '../../../../../lib/team-avatar'
import { teamsFromMe } from '../../../../../lib/teams'
import { useAuthSession } from '../../../../../providers/AuthSessionProvider'

/** A grey frame with a picture mark: what a preview shows where a picture has not been chosen. */
const PLACEHOLDER = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="536" height="220" viewBox="0 0 536 220">'
  + '<rect width="536" height="220" rx="4" fill="#e5e7eb"/>'
  + '<g fill="none" stroke="#9ca3af" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">'
  + '<rect x="228" y="76" width="80" height="68" rx="6"/><circle cx="250" cy="98" r="7"/>'
  + '<path d="M232 136l24-22 16 14 14-12 20 20"/></g></svg>',
)}`

/**
 * What a preview needs beside the email itself: whose logo and name it
 * carries, the footer's address, and where its pictures are. A campaign that
 * went out is shown with what went out (`sent`); a draft with what would go
 * now. Nothing in a preview is counted and its footer links lead nowhere.
 */
export const useEmailPreviewContext = (input: {
  /** A draft's pictures by Documents page id: object addresses the reader's own session fetched. */
  pictureUrl?: (pictureId: string) => string | null
  previewText: string
  sent?: NewsletterSendContext | null
  subject: string
}): NewsletterRenderContext => {
  const { i18n } = useTranslation()
  const { me, token } = useAuthSession()
  const sent = input.sent ?? null
  const settings = useNewsletterSettings(!sent)
  const team = useMemo(() => teamsFromMe(me).find((entry) => entry.active) ?? null, [me])
  const revision = useTeamAvatarRevision()
  const avatar = useTeamAvatarUrl({
    directoryImageFirst: true, enabled: !sent, imageUrl: team?.avatarImageUrl, revision, token,
  })
  const language = UiLanguageSchema.safeParse(i18n.language)
  const { pictureUrl, previewText, subject } = input
  return useMemo(() => newsletterPreviewContext({
    language: sent?.language ?? (language.success ? language.data : 'en-GB'),
    logoUrl: sent ? sent.logoUrl : avatar,
    missingPictureUrl: PLACEHOLDER,
    pictureUrl: sent ? (id) => sent.pictures[id] ?? null : pictureUrl ?? (() => null),
    postalAddress: sent?.postalAddress ?? settings.data?.postalAddress ?? '',
    previewText,
    subject,
    teamName: sent?.teamName ?? team?.label ?? '',
  }), [avatar, language.data, language.success, pictureUrl, previewText, sent, settings.data?.postalAddress, subject,
    team?.label])
}
