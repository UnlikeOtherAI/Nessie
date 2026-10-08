import { usePersonalSettingsPath } from '../../navigation/usePersonalSettingsPath'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useNavigate } from 'react-router-dom'
import { useActivateStatus, useClearActiveStatus, useCreateStatus, useStatuses } from '../../facades/statuses/hooks'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { FormError } from '../../components/shared/FormActions'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { createListPageStore } from '../../components/shared/list-page-state'
import { CreateStatusDialog } from './statuses/CreateStatusDialog'
import { StatusesTable } from './statuses/StatusesTable'

const statusesListStore = createListPageStore()

/**
 * Statuses — the list.
 *
 * It was a two-column card layout: an add form and a rail of status cards on
 * the left, the selected status's editor on the right, both in one component.
 * It is now the admin's ordinary list shape — one header, one table, one pager
 * — and a status is its own screen at `/settings/status/:statusId`, which is
 * the route it already had.
 */
export const StatusesPage = () => {
  const { t } = useTranslation('settings')
  const navigate = useNavigate()
  const settingsPath = usePersonalSettingsPath()
  const statuses = useStatuses()
  // Memoised so the empty-array fallback is not a fresh literal every render.
  const statusRows = useMemo(() => statuses.data ?? [], [statuses.data])
  const clearActiveStatus = useClearActiveStatus()
  const activateStatus = useActivateStatus()
  const createStatus = useCreateStatus()
  const [createOpen, setCreateOpen] = useState(false)
  // A clear that silently failed would leave a person believing their status
  // was down when everyone can still see it, which is the one outcome this
  // screen must never produce.
  const [actionError, setActionError] = useState<string | null>(null)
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

  const [initialState] = useState(statusesListStore.load)
  const [pageSize, setPageSize] = useState(initialState.pageSize)
  const [requestedPage, setRequestedPage] = useState(initialState.page)

  const totalPages = Math.max(1, Math.ceil(statusRows.length / pageSize))
  const page = Math.min(requestedPage, totalPages - 1)
  const pageStatuses = statusRows.slice(page * pageSize, page * pageSize + pageSize)
  const rangeStart = statusRows.length === 0 ? 0 : page * pageSize + 1
  const rangeEnd = Math.min((page + 1) * pageSize, statusRows.length)

  useEffect(() => {
    statusesListStore.save({ page, pageSize })
  }, [page, pageSize])

  // Whichever status is showing now, on any page of the list: clearing it is
  // an act on that status, so it sits beside it rather than in the header.
  const activeStatus = statusRows.find((status) => status.activeNow || status.isActive)
  const clearActive = () => {
    setActionError(null)
    clearActiveStatus.mutate(undefined, {
      onError: (error) =>
        setActionError(
          error instanceof Error
            ? error.message
            : t('statuses.clearFailed'),
        ),
    })
  }

  const actions: PageHeaderAction[] = [
    {
      icon: 'plus',
      id: 'new-status',
      label: t('statuses.newStatus'),
      onSelect: () => setCreateOpen(true),
      primary: true,
      priority: 100,
    },
  ]

  return (
    <SettingsPanel
      actions={actions}
      eyebrow={t('security.yourSettings')}
      // Always visible: an empty or single-page list keeps its size control,
      // and the table above it does not grow and shrink as pages change.
      footer={
        <PaginationFooter
          canNext={page < totalPages - 1}
          canPrevious={page > 0}
          label={
            statusRows.length === 0
              ? t('statuses.noStatuses')
              : t('statuses.pageRange', { start: rangeStart, end: rangeEnd, count: statusRows.length })
          }
          onPageChange={setRequestedPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setRequestedPage(0)
          }}
          page={page}
          pageCount={totalPages}
          pageSize={pageSize}
        />
      }
      subtitle={
        <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
          {t('statuses.description')}
        </p>
      }
      title={t('statuses.title')}
    >
      <FormError className="mb-3">{actionError}</FormError>

      {activeStatus ? (
        <div className="mb-5">
          <SettingsGroup title={t('statuses.active')}>
            <SettingsRow layout="compact-action" title={(
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden>{activeStatus.emoji || '◦'}</span>
                <span className="break-words">{activeStatus.label}</span>
              </span>
            )}>
              <button className="admin-button admin-button-secondary admin-button-compact"
                disabled={clearActiveStatus.isPending} onClick={clearActive} type="button">
                {t('statuses.clearActive')}
              </button>
            </SettingsRow>
          </SettingsGroup>
        </div>
      ) : null}

      <StatusesTable
        emptyMessage={t('statuses.empty')}
        isLoading={statuses.isPending}
        onActivate={(statusId) => void changeActive(statusId)}
        onClear={() => void changeActive()}
        onOpen={(statusId) => void navigate(settingsPath(`/settings/status/${statusId}`))}
        statuses={pageStatuses}
      />

      <section className="mt-7 grid gap-3">
        <h2 className="text-base font-semibold text-[color:var(--tx)]">{t('statuses.quickAdd')}</h2>
        <div className="flex flex-wrap gap-2">
          {([
            ['📅', t('statuses.presetMeeting')],
            ['🤒', t('statuses.presetSick')],
            ['🌴', t('statuses.presetVacation')],
          ] as const).map(([emoji, label]) => (
            <button className="admin-button admin-button-secondary rounded-full" disabled={createStatus.isPending || activateStatus.isPending} key={label} onClick={() => void quickAdd(emoji, label)} type="button">
              <span aria-hidden>{emoji}</span><span>{label}</span>
            </button>
          ))}
        </div>
      </section>

      <CreateStatusDialog onClose={() => setCreateOpen(false)} open={createOpen} />
    </SettingsPanel>
  )
}
