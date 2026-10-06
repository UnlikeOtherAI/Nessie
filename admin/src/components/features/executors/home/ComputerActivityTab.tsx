import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Icon } from '../../../primitives/icons'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import type { ComputerDetail, ComputerPageActions } from './computer-page-model'
import { useComputerWords } from './computer-presentation'

type ComputerActivityTabProps = {
  actions: ComputerPageActions
  /** Standing ticket access on the computer, which reads its own data. */
  children?: ReactNode
  computer: ComputerDetail
  now: number
  pending: boolean
}

/**
 * Activity: the edits waiting for the person's approval (an agent edited a
 * copy of a folder; nothing reaches the real files until they say so), and
 * what happened recently. The first is theirs whatever their standing; the
 * history is the computer's administrators'.
 */
export const ComputerActivityTab = ({ actions, children, computer, now, pending }: ComputerActivityTabProps) => {
  const { t } = useTranslation('computerPage')
  const words = useComputerWords()
  return <div className="grid gap-8">
    <Section description={t('drafts.description')} title={t('drafts.title')}>
      {computer.drafts.length ? (
        <RowList label={t('drafts.list')}>
          {computer.drafts.map((draft) => (
            <Row
              disabled={pending}
              key={draft.id}
              onClick={() => actions.onReviewDraft(draft.id)}
              subtitle={t('drafts.edited', { ago: words.ago(draft.reviewedAt, now) })}
              title={t('drafts.files', { count: draft.files })}
              trailing={<span className="inline-flex items-center gap-1 text-sm text-[color:var(--lnk)]">
                {t('drafts.review')} <Icon name="chevronRight" size="sm" />
              </span>}
            />
          ))}
        </RowList>
      ) : <p className="text-sm text-[color:var(--tx3)]">{t('drafts.none')}</p>}
    </Section>
    {children}
    {computer.history ? (
      <Section title={t('history.title')}>
        {computer.history.length ? (
          <ul className="grid gap-2">
            {computer.history.map((entry) => (
              <li className="flex flex-wrap gap-x-3 gap-y-1 text-sm" key={entry.id}>
                <span className="w-24 shrink-0 text-xs text-[color:var(--tx3)]">{words.ago(entry.at, now)}</span>
                <span className="text-[color:var(--tx2)]">
                  {t('history.line', { state: t(`history.state.${entry.state}`), work: t(`history.work.${entry.work}`) })}
                </span>
                {entry.channelId ? (
                  <Link className="text-[color:var(--lnk)] hover:underline" to={`/channels/${entry.channelId}`}>
                    {t('history.conversation')}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-[color:var(--tx3)]">{t('history.none')}</p>}
      </Section>
    ) : null}
  </div>
}
