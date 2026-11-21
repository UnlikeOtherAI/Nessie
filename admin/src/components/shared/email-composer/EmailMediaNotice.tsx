import { useTranslation } from 'react-i18next'
import { Notice } from '../../primitives/Notice'
import { documentShareProblem, mediaProblemText, type EmailMediaReview } from './use-email-media-check'

/** The same check answers the inline card state and the reason a send is unavailable. */
export const EmailMediaNotice = ({ review, summarizeSharing = false }: {
  review: EmailMediaReview
  summarizeSharing?: boolean
}) => {
  const { t, i18n } = useTranslation('common')
  const documents = review.report?.documents ?? []
  const refusals = [...review.sendProblems, ...(review.report?.refusals ?? [])]
  const issues = new Set(refusals.flatMap((problem) => {
    const document = documents.find((doc) => 'pageId' in problem && doc.pageId === problem.pageId)
    return document && documentShareProblem(document.state) ? [] : [mediaProblemText(t, problem, document?.title)]
  }))
  for (const { state, title } of documents) {
    const code = documentShareProblem(state)
    if (code) issues.add(mediaProblemText(t, { code, title }))
  }
  const willShare = summarizeSharing && !review.pending ? documents.filter(({ state }) => state === 'willShare') : []
  if (!issues.size && !willShare.length && !review.pending && !review.failed) return null
  return (
    <div className="grid gap-2" data-testid="email-media-notice">
      {review.pending ? <Notice role="status" size="sm" tone="neutral">{t('emailMedia.checking')}</Notice> : null}
      {review.failed ? <Notice size="sm" tone="neutral">{t('emailMedia.checkFailed')}</Notice> : null}
      {issues.size ? <Notice role="alert" size="sm" tone="danger">
        {[...issues].map((issue) => <span className="block" key={issue}>{issue}</span>)}
        <span className="block">{summarizeSharing
          ? t('emailMedia.sendScheduleUnavailable') : t('emailMedia.sendUnavailable')}</span>
      </Notice> : null}
      {willShare.length ? <Notice size="sm" tone="info">{t('emailMedia.sharingSummary', {
        count: willShare.length,
        names: new Intl.ListFormat(i18n.language, { style: 'long' }).format(willShare.map(({ title }) => title)),
      })}</Notice> : null}
    </div>
  )
}
