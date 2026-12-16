import { useTranslation } from 'react-i18next'
import { useReviewTicketStart, useStartTicketWork } from '../../../facades/ticket-work/hooks'

/** Keep the server-issued selection together with its preview. Editing the
 * ticket or switching rules cannot silently replace what a person approved. */
export const TicketStart = ({ taskId, trigger }: {
  taskId: string; trigger: { id: string; name: string }
}) => {
  const { t } = useTranslation('triggers')
  const { t: common } = useTranslation('common')
  const review = useReviewTicketStart(taskId)
  const start = useStartTicketWork(taskId)
  const offer = review.data
  if (start.isSuccess) return <p role="status">{t('detail.ticketStartQueued')}</p>
  return <div data-nessie-site-agent-ignore="" className="grid min-w-0 gap-2 break-words text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <span>{offer?.preview.rule ?? trigger.name}</span>
      {!offer && <button type="button" className="admin-button admin-button-secondary"
        disabled={review.isPending} onClick={event => {
          if (!event.isTrusted) return
          start.reset()
          review.mutate(trigger.id)
        }}>
        {t('detail.runNow')}
      </button>}
    </div>
    {offer && <>
      <strong>{t('ticket.confirmStart', { agent: offer.preview.agent })}</strong>
      <div className="grid max-h-56 gap-1 overflow-auto whitespace-pre-wrap">
        <strong>{offer.preview.title}</strong>
        {offer.preview.purpose && <p>{offer.preview.purpose}</p>}
        {offer.preview.detail && <p>{offer.preview.detail}</p>}
        {offer.preview.evals.map(item => <div key={item.id}>
          <strong>{item.title}</strong>
          <p>{item.description}</p>
          {item.links.map((link, index) => <p key={index}>{link.label && `${link.label} · `}{link.url}</p>)}
        </div>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="admin-button admin-button-secondary" disabled={start.isPending}
          type="button" onClick={() => review.reset()}>{common('cancel')}</button>
        <button className="admin-button admin-button-primary" type="button" disabled={start.isPending}
          onClick={event => event.isTrusted && start.mutate({ triggerId: trigger.id, confirmation: offer.confirmation },
            { onError: () => review.reset() })}>{t('ticket.startOne')}</button>
      </div>
    </>}
    {(review.isError || start.isError) && <p role="alert">{t('ticket.reviewAgain')}</p>}
  </div>
}
