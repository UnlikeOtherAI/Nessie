import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { parseEmailDocumentAddress } from '@nessie/schemas'
import { documentShareProblem, mediaProblemText } from '../email-composer/use-email-media-check'
import { EmailMediaReviewContext } from './email-media-review-context'

export const useMediaAnnotation = ({ href, attachmentId, title, shared }: {
  href?: string; attachmentId?: string; title?: string; shared?: boolean
}): { issue?: string; help?: string } => {
  const { t } = useTranslation('common')
  const review = useContext(EmailMediaReviewContext)
  const address = href ? parseEmailDocumentAddress(href) : null
  const document = review?.report?.documents.find(({ pageId }) => pageId === address?.pageId)
  const code = document && documentShareProblem(document.state)
  if (document && code) return { issue: mediaProblemText(t, { code }, document.title || title) }
  const refusal = [...(review?.sendProblems ?? []), ...(review?.report?.refusals ?? [])].find((problem) =>
    ('attachmentId' in problem && attachmentId && problem.attachmentId === attachmentId)
    || ('pageId' in problem && address && problem.pageId === address.pageId))
  if (refusal) return { issue: mediaProblemText(t, refusal, document?.title ?? title) }
  if (shared) return { help: t('emailMedia.sentSharing') }
  if (document?.state === 'shared') return { help: t('emailMedia.alreadyShared') }
  if (document?.state === 'willShare') return { help: t('emailMedia.willShare') }
  return {}
}
