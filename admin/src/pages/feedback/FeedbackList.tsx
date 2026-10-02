import { useTranslation } from 'react-i18next'
import type { PagedList } from '../../facades/pagination/usePagedList'
import { QueryState } from '../../components/shared/QueryState'
import { DataTable, type DataTableColumn } from '../../components/shared/DataTable'
import { Pill } from '../../components/primitives/Pill'
import type { FeedbackRecord } from '../../lib/api-client'
import { feedbackStatusKey, feedbackStatusTone } from './feedback-presentation'

export const FeedbackList = ({ list }: { list: PagedList<FeedbackRecord> }) => {
  const { t, i18n } = useTranslation('feedback')
  const metadata = (item: FeedbackRecord) => {
    const key = feedbackStatusKey(item.status)
    return <div className="flex flex-wrap items-center gap-2">
      <Pill radius="chip" size="sm" tone={feedbackStatusTone(item.status)}>{key ? t(key) : item.status}</Pill>
      <span className="text-xs text-[color:var(--tx3)]">
        {new Date(item.createdAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language)}
      </span>
    </div>
  }
  const columns: DataTableColumn<FeedbackRecord>[] = [
    {
      key: 'feedback', header: t('list.heading'), render: (item) => <>
        <span className="font-medium">{item.title}</span>
        <span className="mt-1 block whitespace-pre-wrap break-words text-sm text-[color:var(--tx2)]">{item.body}</span>
        <div className="mt-2 sm:hidden">{metadata(item)}</div>
        <div className="mt-2 flex flex-wrap gap-3 text-xs text-[color:var(--tx3)]">
          {item.attachmentFilename && <span>📎 {item.attachmentFilename}</span>}
          {item.githubIssueUrl && <a className="text-[color:var(--lnk)] hover:underline" href={item.githubIssueUrl}
            rel="noreferrer" target="_blank">
            {t('list.viewIssue', { number: item.githubIssueNumber ? ` #${item.githubIssueNumber}` : '' })}
          </a>}
        </div>
      </>,
    },
    { key: 'status', header: '', render: metadata, secondary: true, width: '15rem' },
  ]
  return <QueryState emptyLabel={t('list.empty')} errorLabel={t('list.error')}
    isEmpty={list.items.length === 0} loadingLabel={t('list.loading')} query={list.query}>
    {() => <DataTable columns={columns} expandable={false} label={t('list.heading')}
      layout="fixed" rowKey={(item) => item.id} rows={list.items} />}
  </QueryState>
}
