import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createListPageStore } from '../../../components/shared/list-page-state'
import { useClientPagination } from '../../../facades/pagination/useClientPagination'
import {
  useActivateStatus, useClearActiveStatus, useCreateStatus, useStatuses,
} from '../../../facades/statuses/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'

const statusesListStore = createListPageStore()

export function useStatusesList() {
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

  const footer = {
    canNext: pagination.canNext, canPrevious: pagination.canPrevious,
    label: pagination.total === 0 ? t('statuses.noStatuses')
      : t('statuses.pageRange', { start: pagination.rangeStart, end: pagination.rangeEnd, count: pagination.total }),
    onPageChange: pagination.setPage, onPageSizeChange: pagination.setPageSize,
    page: pagination.page, pageCount: pagination.pageCount, pageSize: pagination.pageSize,
  }
  const presets = [
    ['📅', t('statuses.presetMeeting')],
    ['🤒', t('statuses.presetSick')],
    ['🌴', t('statuses.presetVacation')],
  ] as const
  const open = (id: string) => void navigate(settingsPath(`/settings/status/${id}`))
  const busy = createStatus.isPending || activateStatus.isPending || clearActiveStatus.isPending
  return {
    t, statuses, pageRows: pagination.pageRows, busy, open, actionError, quickAdd, changeActive, footer, presets,
    createOpen, setCreateOpen,
  }
}
