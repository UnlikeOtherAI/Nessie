import { Button } from '../../components/primitives/Button'
import { Icon } from '../../components/primitives/icons'
import { Notice } from '../../components/primitives/Notice'
import { FormError } from '../../components/shared/FormActions'
import { Section } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { CreateStatusDialog } from './statuses/CreateStatusDialog'
import { StatusesTable } from './statuses/StatusesTable'
import { useStatusesList } from '../../components/features/statuses/useStatusesList'

const StatusesList = ({ frame }: { frame: 'page' | 'section' }) => {
  const { t, statuses, pageRows, busy, open, actionError, quickAdd, changeActive, footer: pagination,
    presets, createOpen, setCreateOpen } = useStatusesList()
  const actions: PageHeaderAction[] = [{
    icon: 'plus', id: 'new-status', label: t('statuses.newStatus'),
    onSelect: () => setCreateOpen(true), primary: true, priority: 100,
  }]

  const showList = statuses.isSuccess || Boolean(statuses.data?.length)
  const footer = showList ? <PaginationFooter {...pagination} /> : null

  const content = (
    <>
      <FormError className="mb-3">{actionError}</FormError>
      {statuses.isError ? (
        <Notice className="mb-3" role="alert" tone="danger">
          {t('statuses.loadFailed')}{' '}
          <button className="underline" disabled={statuses.isFetching}
            onClick={() => void statuses.refetch()} type="button">{t('common.retry')}</button>
        </Notice>
      ) : null}
      {showList || statuses.isPending ? <StatusesTable
        disabled={busy}
        emptyMessage={t('statuses.empty')}
        isLoading={statuses.isPending}
        onActivate={(statusId) => void changeActive(statusId)}
        onClear={() => void changeActive()}
        onOpen={open}
        statuses={pageRows}
      /> : null}
      {showList ? <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-sm text-[color:var(--tx2)]">{t('statuses.quickAdd')}</span>
        {presets.map(([emoji, label]) => (
          <Button compact disabled={busy} key={label}
            onClick={() => void quickAdd(emoji, label)}>
            <span aria-hidden>{emoji}</span><span>{label}</span>
          </Button>
        ))}
      </div> : null}
      <CreateStatusDialog onClose={() => setCreateOpen(false)} open={createOpen} />
    </>
  )

  if (frame === 'section') {
    return (
      <Section
        actions={(
          <Button compact onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size="sm" />
            {t('statuses.newStatus')}
          </Button>
        )}
        description={t('statuses.description')}
        title={t('statuses.title')}
      >
        <div>
          {content}
          {footer}
        </div>
      </Section>
    )
  }

  return (
    <SettingsPanel
      actions={actions}
      eyebrow={t('security.yourSettings')}
      footer={footer}
      subtitle={<p className="max-w-3xl text-sm text-[color:var(--tx3)]">{t('statuses.description')}</p>}
      title={t('statuses.title')}
    >
      {content}
    </SettingsPanel>
  )
}

export const StatusesPage = () => <StatusesList frame="page" />
export const StatusesSection = () => <StatusesList frame="section" />
