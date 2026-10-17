import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  CONTACT_FORM_SUBMISSION_FILTERS,
  type ContactForm,
  type ContactFormSubmission,
  type ContactFormSubmissionFilter,
  type NewsletterRecordRef,
} from '@nessie/schemas'

import { useContactSubmissions } from '../../../../facades/comms-contact-forms/hooks'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Pill } from '../../../primitives/Pill'
import { TabBar } from '../../../primitives/TabBar'
import { DataTable } from '../../../shared/DataTable'
import { EmptyState } from '../../../shared/EmptyState'
import { ListToolbar } from '../../../shared/ListToolbar'
import { QueryState } from '../../../shared/QueryState'
import { formatMoment } from '../newsletter/newsletter-format'
import { MARKETING_TONE, SubmissionDialog, answerText } from './SubmissionDialog'

const SEARCH_DELAY_MS = 300

/** The first long answer, which is usually the message, in one line. */
const preview = (form: ContactForm, row: ContactFormSubmission, yes: string): string => {
  const message = form.fields.find((field) => field.kind === 'textarea')
  return message ? answerText(form, message.tag, row.values[message.tag], yes) : ''
}

/**
 * Who wrote in through the form, newest first. The server holds them: the
 * strip and the search are its query, a page arrives at a time. An unread
 * message is bold until somebody in the team opens it.
 */
export const ContactSubmissionsTab = ({ form, onOpenRecord }: {
  form: ContactForm
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { i18n, t } = useTranslation('contactForms')
  const [show, setShow] = useTabParam<ContactFormSubmissionFilter>('show', CONTACT_FORM_SUBMISSION_FILTERS, 'all')
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const [draft, setDraft] = useState(query)
  const [synced, setSynced] = useState(query)
  if (synced !== query) {
    setSynced(query)
    setDraft(query)
  }
  useEffect(() => {
    if (draft.trim() === query) return undefined
    const timer = window.setTimeout(() => setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (draft.trim()) next.set('q', draft.trim())
      else next.delete('q')
      return next
    }, { replace: true }), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [draft, query, setParams])

  const submissions = useContactSubmissions(form.id, show, query)
  // The message open holds itself: opening one marks it read, and under Unread the list then leaves it out.
  const [open, setOpen] = useState<ContactFormSubmission | null>(null)
  const rows = submissions.data?.pages.flatMap((page) => page.submissions) ?? []
  const meta = submissions.data?.pages[0]?.meta
  const loaded = submissions.data !== undefined
  const yes = t('submissions.yes')

  const table = (list: ContactFormSubmission[], loading = false) => (
    <DataTable
      columns={[
        {
          header: t('submissions.person'),
          key: 'person',
          render: (row) => (
            <div className="min-w-0">
              <div className={`truncate ${row.readAt === null ? 'font-semibold' : 'font-medium'}`}>{row.name || row.email}</div>
              {row.name ? <div className="truncate text-xs text-[color:var(--tx2)]">{row.email}</div> : null}
              <div className="mt-1 truncate text-xs text-[color:var(--tx3)] @3xl:hidden">{preview(form, row, yes)}</div>
            </div>
          ),
        },
        {
          header: t('submissions.message'),
          hideWhenNarrow: true,
          key: 'message',
          render: (row) => <span className="line-clamp-2 max-w-[26rem] text-[color:var(--tx2)]">{preview(form, row, yes)}</span>,
        },
        {
          header: t('submissions.marketingHeader'),
          hideWhenNarrow: true,
          key: 'marketing',
          render: (row) => (row.marketing === 'none' ? <span className="text-[color:var(--tx3)]">—</span> : (
            <Pill height="control" radius="chip" tone={MARKETING_TONE[row.marketing]}>{t(`submissions.marketing.${row.marketing}`)}</Pill>
          )),
        },
        {
          header: t('submissions.received'),
          hideWhenNarrow: true,
          key: 'createdAt',
          render: (row) => (
            <span className="whitespace-nowrap text-[color:var(--tx2)]">{formatMoment(row.createdAt, i18n.language)}</span>
          ),
        },
      ]}
      expandable={false}
      label={t('submissions.label')}
      loading={loading}
      onRowClick={setOpen}
      rowActionLabel={(row) => t('submissions.openNamed', { name: row.name || row.email })}
      rowKey={(row) => row.id}
      rows={list}
    />
  )

  return (
    <>
      <ListToolbar
        count={!loaded || !meta ? undefined : rows.length < meta.total
          ? t('submissions.showing', { shown: rows.length, total: meta.total })
          : t('submissions.count', { count: meta.total })}
        search={{ label: t('submissions.search'), onChange: setDraft, value: draft }}
      >
        <TabBar
          ariaLabel={t('submissions.filterLabel')}
          items={CONTACT_FORM_SUBMISSION_FILTERS.map((value) => ({
            count: value === 'all' ? undefined : meta?.counts[value], label: t(`submissions.filters.${value}`), value,
          }))}
          onChange={setShow}
          role="radiogroup"
          size="sm"
          value={show}
        />
      </ListToolbar>
      {!loaded && !submissions.isError ? table([], true) : (
        <QueryState errorLabel={t('submissions.loadFailed')} loadingLabel={t('submissions.loading')} query={submissions}>
          {() => rows.length === 0 ? (
            <EmptyState>{t(form.counts.total === 0 ? 'submissions.nobodyYet' : 'submissions.empty')}</EmptyState>
          ) : (
            <>
              {table(rows)}
              {submissions.hasNextPage ? (
                <div className="flex justify-center">
                  <button className="admin-button admin-button-secondary" disabled={submissions.isFetchingNextPage}
                    onClick={() => void submissions.fetchNextPage()} type="button">
                    {t(submissions.isFetchingNextPage ? 'submissions.loadingMore' : 'submissions.more')}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </QueryState>
      )}
      <SubmissionDialog form={form} onClose={() => setOpen(null)} onOpenRecord={onOpenRecord} submission={open} />
    </>
  )
}
