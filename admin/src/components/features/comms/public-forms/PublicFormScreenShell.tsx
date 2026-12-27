import { useState, type ReactNode } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type {
  CommsContactList,
  NewsletterSender,
  NewsletterSignupInstallation,
  NewsletterSignupProperty,
} from '@nessie/schemas'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { useNewsletterSenders } from '../../../../facades/comms-newsletter/hooks'
import { useSignupProperties } from '../../../../facades/comms-newsletter/signup-hooks'
import { useTitleRename } from '../../../../hooks/useTitleRename'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Pill } from '../../../primitives/Pill'
import { TabBar } from '../../../primitives/TabBar'
import { EmptyState } from '../../../shared/EmptyState'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { QueryState } from '../../../shared/QueryState'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { FormInstallation } from '../newsletter/signup/WebsiteChannels'

/** Whether a public form takes entries, as one word; the sentence beside it says why not. */
export const PublicFormStatusPill = ({ blocked, blockedLabel, openLabel }: {
  blocked: unknown
  blockedLabel: string
  openLabel: string
}) => (blocked
  ? <Pill height="control" radius="chip" tone="warning">{blockedLabel}</Pill>
  : <Pill height="control" radius="chip" tone="success">{openLabel}</Pill>)

type FormSupportData = {
  lists: CommsContactList[]
  properties: NewsletterSignupProperty[]
  senders: NewsletterSender[]
}

type FormQuery<T> = {
  data: T | undefined
  error: unknown
  isError: boolean
  isLoading: boolean
  refetch: () => unknown
}

type FormBase = {
  blocked: unknown
  id: string
  installation: NewsletterSignupInstallation | null
  name: string
}

const PublicFormScreenBody = <T extends FormBase, TRecordsTab extends string>({
  form,
  formatError,
  maxNameLength,
  onBack,
  onRename,
  pageUrl,
  recordsCount,
  recordsTab,
  renderDeleteDialog,
  renderEmbed,
  renderRecords,
  renderSetup,
  setupLoadingVariant,
  standing,
  statusPill,
  words,
}: {
  form: T
  formatError: (error: unknown, fallback: string) => string
  maxNameLength: number
  onBack: () => void
  onRename: (name: string) => Promise<unknown>
  pageUrl: string
  recordsCount?: number
  recordsTab: TRecordsTab
  renderDeleteDialog: (open: boolean, onClose: () => void) => ReactNode
  renderEmbed: () => ReactNode
  renderRecords: () => ReactNode
  renderSetup: (support: FormSupportData) => ReactNode
  setupLoadingVariant?: 'detail' | 'list'
  standing: string
  statusPill: ReactNode
  words: {
    deleteAction: string
    moreAction: string
    openPage: string
    renameFailed: string
    renameLabel: string
    setupLoadFailed: string
    setupLoading: string
    tabLabels: Record<'embed' | 'form' | TRecordsTab, string>
    tabsLabel: string
  }
}) => {
  const lists = useContactLists()
  const senders = useNewsletterSenders()
  const properties = useSignupProperties()
  const tabs = ['form', 'embed', recordsTab] as readonly ('embed' | 'form' | TRecordsTab)[]
  const [tab, setTab] = useTabParam('tab', tabs, 'form', { clears: ['show', 'q'] })
  const [deleting, setDeleting] = useState(false)
  const title = useTitleRename(form.name, onRename)
  const support = {
    isError: lists.isError || senders.isError || properties.isError,
    isLoading: lists.isLoading || senders.isLoading || properties.isLoading,
    refetch: () => Promise.all([lists.refetch(), senders.refetch(), properties.refetch()]),
  }
  const actions: PageHeaderAction[] = [
    { href: pageUrl, icon: 'link', id: 'open-page', kind: 'link',
      label: words.openPage, priority: 50, rel: 'noreferrer', target: '_blank' },
    { id: 'more', items: [{ id: 'delete', label: words.deleteAction, onSelect: () => setDeleting(true) }],
      kind: 'menu', label: words.moreAction, priority: 10 },
  ]
  return (
    <>
      <ScreenHeader actions={actions} onBack={onBack}
        rename={{ label: words.renameLabel, maxLength: maxNameLength, onRename: title.rename }}
        title={title.name} />
      <PageBody className="gap-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          {statusPill}
          <span>{standing}</span>
          <span aria-hidden="true">·</span>
          <FormInstallation form={form} />
          <SaveStatus error={title.autosave.error ? formatError(title.autosave.error, words.renameFailed) : null}
            onRetry={title.autosave.retry} state={title.autosave.state} />
        </div>
        <TabBar
          ariaLabel={words.tabsLabel}
          items={tabs.map((value) => ({
            count: value === recordsTab ? recordsCount : undefined,
            label: words.tabLabels[value],
            value,
          }))}
          onChange={setTab}
          value={tab}
        />
        {tab === recordsTab ? renderRecords()
          : tab === 'embed' ? renderEmbed() : (
            <QueryState errorLabel={words.setupLoadFailed} loadingLabel={words.setupLoading}
              loadingVariant={setupLoadingVariant} query={support}>
              {() => renderSetup({
                lists: lists.data ?? [],
                properties: properties.data ?? [],
                senders: senders.data ?? [],
              })}
            </QueryState>
          )}
      </PageBody>
      {renderDeleteDialog(deleting, () => setDeleting(false))}
    </>
  )
}

/** Shared screen shell for ContactFormScreen and SignupFormScreen. */
export const PublicFormScreenShell = <T extends FormBase, TRecordsTab extends string>({
  fallbackTitle,
  formatError,
  loadFailedLabel,
  loadingLabel,
  maxNameLength,
  notFoundLabel,
  onBack,
  pageUrl,
  query,
  recordsCount,
  recordsTab,
  renameMutation,
  renderDeleteDialog,
  renderEmbed,
  renderRecords,
  renderSetup,
  setupLoadingVariant,
  standing,
  statusPill,
  words,
}: {
  fallbackTitle: string
  formatError: (error: unknown, fallback: string) => string
  loadFailedLabel: string
  loadingLabel: string
  maxNameLength: number
  notFoundLabel: string
  onBack: () => void
  pageUrl: (form: T) => string
  query: FormQuery<T>
  recordsCount: (form: T) => number | undefined
  recordsTab: TRecordsTab
  renameMutation: { mutateAsync: (input: { id: string; patch: { name: string } }) => Promise<unknown> }
  renderDeleteDialog: (form: T, open: boolean, onClose: () => void) => ReactNode
  renderEmbed: (form: T) => ReactNode
  renderRecords: (form: T) => ReactNode
  renderSetup: (form: T, support: FormSupportData) => ReactNode
  setupLoadingVariant?: 'detail' | 'list'
  standing: (form: T) => string
  statusPill: (form: T) => ReactNode
  words: {
    deleteAction: string
    moreAction: string
    openPage: string
    renameFailed: string
    renameLabel: string
    setupLoadFailed: string
    setupLoading: string
    tabLabels: Record<'embed' | 'form' | TRecordsTab, string>
    tabsLabel: string
  }
}) => {
  if (!query.data) {
    const gone = query.error instanceof ApiClientError && query.error.status === 404
    return (
      <>
        <ScreenHeader onBack={onBack} title={fallbackTitle} />
        <PageBody>
          {gone ? <EmptyState>{notFoundLabel}</EmptyState> : (
            <QueryState errorLabel={loadFailedLabel} loadingLabel={loadingLabel} query={query}>{() => null}</QueryState>
          )}
        </PageBody>
      </>
    )
  }
  const form = query.data
  // A form opened after another has its own fields to hold: nothing typed into one may land in the next.
  return (
    <PublicFormScreenBody
      form={form}
      formatError={formatError}
      key={form.id}
      maxNameLength={maxNameLength}
      onBack={onBack}
      onRename={(name) => renameMutation.mutateAsync({ id: form.id, patch: { name } })}
      pageUrl={pageUrl(form)}
      recordsCount={recordsCount(form)}
      recordsTab={recordsTab}
      renderDeleteDialog={(open, onClose) => renderDeleteDialog(form, open, onClose)}
      renderEmbed={() => renderEmbed(form)}
      renderRecords={() => renderRecords(form)}
      renderSetup={(support) => renderSetup(form, support)}
      setupLoadingVariant={setupLoadingVariant}
      standing={standing(form)}
      statusPill={statusPill(form)}
      words={words}
    />
  )
}
