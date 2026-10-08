import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCancelConversationReminder, useConversationReminders } from '../../../../facades/threads/reminders'

/** The conversation's pending agent check-backs, with direct person cancellation. */
export const ConversationReminders = ({ threadId }: { threadId: string }) => {
  const { t } = useTranslation('channels')
  const query = useConversationReminders(threadId)
  const cancel = useCancelConversationReminder(threadId)
  const [failedReminderId, setFailedReminderId] = useState<string | null>(null)
  const reminders = query.data?.pages.flatMap((page) => page.reminders) ?? []
  if (query.isPending || (reminders.length === 0 && !query.isError && !query.hasNextPage)) return null
  return (
    <section aria-label={t('reminders.title')} className="border-t border-[color:var(--sep)] pt-5">
      <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('reminders.title')}</h2>
      {query.isError ? <p className="mt-2 text-sm text-[color:var(--tx3)]">{t('reminders.loadFailed')}</p> : (
        <ul className="mt-2 divide-y divide-[color:var(--sep)]">
          {reminders.map((reminder) => (
            <li className="flex items-center gap-3 py-3" key={reminder.id}>
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm text-[color:var(--tx)]">{reminder.note}</p>
                <time className="text-xs text-[color:var(--tx3)]" dateTime={reminder.dueAt.toISOString()}>
                  {t('reminders.due', { time: reminder.dueAt.toLocaleString() })}
                </time>
                {failedReminderId === reminder.id ? (
                  <p className="mt-1 text-sm text-[color:var(--danger)]" role="alert">
                    {t('reminders.cancelFailed')}
                  </p>
                ) : null}
              </div>
              <button
                className="min-h-11 rounded-md px-3 text-sm text-[color:var(--tx)] hover:bg-[color:var(--overlay-weak)]"
                disabled={cancel.isPending}
                onClick={() => {
                  setFailedReminderId(null)
                  cancel.mutate(reminder.id, {
                    onError: () => setFailedReminderId(reminder.id),
                  })
                }}
                type="button"
              >{t('reminders.cancel')}</button>
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage ? <button className="min-h-11 text-sm text-[color:var(--accent)]"
        disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()} type="button">
        {t('reminders.more')}
      </button> : null}
    </section>
  )
}
