import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { useMutation } from '../../../providers/useContentMutation'
import { useApiClient } from '../../../providers/ApiClientProvider'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { refreshWrittenKnowledgePage } from '../../../facades/knowledge/written-directory'
import { claimError } from '../../../lib/claimed-errors'
import { Dialog } from '../../shared/Dialog'
import { KnowledgeDocumentPicker } from './KnowledgeDocumentPicker'

type Props = { page: KnowledgePageRecord; sheet: string; versionId: string; draftRevision: number; onClose: () => void;
  linked: boolean
  current?: { pageId: string; spaceId: string } }

export const WorkbookProgressDialog = ({ page, sheet, versionId, draftRevision, current, linked, onClose }: Props) => {
  const { t } = useTranslation('knowledgeContent')
  const api = useApiClient()
  const cache = useQueryClient()
  const [observed] = useState(() => ({ sourceVersionId: versionId, sourceDraftRevision: draftRevision,
    sheet, expectedRevision: page.revision }))
  const [selected, setSelected] = useState<{ pageId: string; spaceId: string } | undefined>(current)
  const save = useMutation({
    mutationFn: (progressPageId: string | null) => api.post<KnowledgePageRecord>(
      `/api/v1/knowledge/pages/${page.id}/workbook-progress`,
      { ...observed, progressPageId }),
    onSuccess: async result => {
      await refreshWrittenKnowledgePage(cache, api, result, true)
      onClose()
    },
    onError: claimError,
  })
  const changed = save.error instanceof ApiClientError && save.error.status === 409
  const unlinking = save.variables === null
  const disabled = save.isPending || changed
  const failure = changed ? t('workbook.progressChanged')
    : unlinking ? t('workbook.progressUnlinkError') : t('workbook.progressSaveError')
  const errorRef = useRef<HTMLParagraphElement>(null)
  // Disabling the focused submit button can put focus on the page body.
  // Keep the error and the next Escape inside the dialog, even on a 409
  // where neither submit button becomes available again.
  useLayoutEffect(() => {
    if (save.error) errorRef.current?.focus()
  }, [save.error])
  return <Dialog dismissDisabled={save.isPending} onClose={onClose} open size="md" title={t('workbook.linkProgress')}
    footer={<div className="flex flex-wrap justify-end gap-2">
      {linked ? <button className="admin-button admin-button-secondary" disabled={disabled}
        onClick={() => save.mutate(null)} type="button">
        {save.isPending && unlinking ? t('saving') : t('workbook.unlinkProgress')}
      </button> : null}
      <button className="admin-button admin-button-primary" disabled={!selected || disabled}
        onClick={() => selected && save.mutate(selected.pageId)} type="button">
        {save.isPending && !unlinking ? t('saving') : t('workbook.linkProgress')}
      </button>
    </div>}>
    <p className="mb-4 text-sm text-[color:var(--tx2)]">{t('workbook.progressHelp')}</p>
    <p className="mb-4 text-sm text-[color:var(--tx2)]">{t('workbook.progressColumns')}</p>
    <KnowledgeDocumentPicker disabled={disabled} label={t('workbook.progressSpreadsheet')} mode="spreadsheet"
      onSelect={({ page: chosen, spaceId }) => {
        if (save.isError) save.reset()
        setSelected(chosen ? { pageId: chosen.id, spaceId } : undefined)
      }}
      selectedId={selected?.pageId} selectedSpaceId={selected?.spaceId} />
    {save.isError ? <p className="mt-3 text-sm text-[color:var(--danger-text)]" ref={errorRef}
      role="alert" tabIndex={-1}>{failure}</p> : null}
  </Dialog>
}
