import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../components/primitives/Button'
import { Icon } from '../../components/primitives/icons'
import { FormError } from '../../components/shared/FormActions'
import { createListPageStore } from '../../components/shared/list-page-state'
import { Section } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useClientPagination } from '../../facades/pagination/useClientPagination'
import { useActivateStatus, useClearActiveStatus, useCreateStatus, useStatuses } from '../../facades/statuses/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../navigation/usePersonalSettingsPath'
import { CreateStatusDialog } from './statuses/CreateStatusDialog'
import { StatusesTable } from './statuses/StatusesTable'

const statusesListStore = createListPageStore()

const StatusesList = ({ frame }: { frame: 'page' | 'section' }) => {
  const { t } = useTranslation('settings')
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const statuses = useStatuses()
  const statusRows = useMemo(() => statuses.data ?? [], [statuses.data])
  const clearActiveStatus = useClearActiveStatus()
  const activateStatus = useActivateStatus()
  const createStatus = useCreateStatus()
  const [createOpen, setCreateOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const pagination = useClientPagination(statusRows, 'statuses', statusesListStore)

  const quickAdd = async (emoji: string, label: string) => {
    setActionError(null)
    try {
      const existing = statusRows.find((status) => status.emoji === emoji && status.label === label)
      const statusId = existing?.id ?? (await createStatus.mutateAsync({ emoji, label })).id
      await activateStatus.mutateAsync(statusId)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('statuses.createFailed'))
    }
  }

  const changeActive = async (statusId?: string) => {
    setActionError(null)
    try {
      if (statusId) await activateStatus.mutateAsync(statusId)
      else await clearActiveStatus.mutateAsync()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('statuses.clearFailed'))
    }
  }

  const actions: PageHeaderAction[] = [{
    icon: 'plus', id: 'new-status', label: t('statuses.newStatus'),
    onSelect: () => setCreateOpen(true), primary: true, priority: 100,
  }]

  const footer = (
    <PaginationFooter
      canNext={pagination.canNext}
      canPrevious={pagination.canPrevious}
      label={pagination.total === 0
        ? t('statuses.noStatuses')
        : t('statuses.pageRange', { start: pagination.rangeStart, end: pagination.rangeEnd, count: pagination.total })}
      onPageChange={pagination.setPage}
      onPageSizeChange={pagination.setPageSize}
      page={pagination.page}
      pageCount={pagination.pageCount}
      pageSize={pagination.pageSize}
    />
  )

  const content = (
    <>
      <FormError className="mb-3">{actionError}</FormError>
      <StatusesTable
        emptyMessage={t('statuses.empty')}
        isLoading={statuses.isPending}
        onActivate={(statusId) => void changeActive(statusId)}
        onClear={() => void changeActive()}
        onOpen={(statusId) => void navigate(settingsPath(`/settings/status/${statusId}`))}
        statuses={pagination.pageRows}
      />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-sm text-[color:var(--tx2)]">{t('statuses.quickAdd')}</span>
        {([
          ['📅', t('statuses.presetMeeting')],
          ['🤒', t('statuses.presetSick')],
          ['🌴', t('statuses.presetVacation')],
        ] as const).map(([emoji, label]) => (
          <Button compact disabled={createStatus.isPending || activateStatus.isPending} key={label}
            onClick={() => void quickAdd(emoji, label)}>
            <span aria-hidden>{emoji}</span><span>{label}</span>
          </Button>
        ))}
      </div>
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
