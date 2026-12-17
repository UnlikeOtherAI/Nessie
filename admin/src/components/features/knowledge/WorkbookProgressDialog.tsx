import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../../providers/useContentMutation'
import { useApiClient } from '../../../providers/ApiClientProvider'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { refreshWrittenKnowledgePage } from '../../../facades/knowledge/written-directory'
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
  const [error, setError] = useState(false)
  const save = useMutation({
    mutationFn: (progressPageId: string | null) => api.post<KnowledgePageRecord>(
      `/api/v1/knowledge/pages/${page.id}/workbook-progress`,
      { ...observed, progressPageId }),
    onSuccess: async result => {
      await refreshWrittenKnowledgePage(cache, api, result, true)
      await cache.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) }).catch(() => undefined)
      onClose()
    },
    onError: () => setError(true),
  })
  return <Dialog dismissDisabled={save.isPending} onClose={onClose} open size="md" title={t('workbook.linkProgress')}
    footer={<div className="flex flex-wrap justify-end gap-2">
      {linked ? <button className="admin-button admin-button-secondary" disabled={save.isPending}
        onClick={() => save.mutate(null)} type="button">{t('workbook.unlinkProgress')}</button> : null}
      <button className="admin-button admin-button-primary" disabled={!selected || save.isPending}
        onClick={() => selected && save.mutate(selected.pageId)} type="button">
        {save.isPending ? t('saving') : t('workbook.linkProgress')}
      </button>
    </div>}>
    <p className="mb-4 text-sm text-[color:var(--tx2)]">{t('workbook.progressHelp')}</p>
    <p className="mb-4 text-sm text-[color:var(--tx2)]">{t('workbook.progressColumns')}</p>
    <KnowledgeDocumentPicker label={t('workbook.progressSpreadsheet')} mode="spreadsheet"
      onSelect={({ page: chosen, spaceId }) => {
        setError(false)
        setSelected(chosen ? { pageId: chosen.id, spaceId } : undefined)
      }}
      selectedId={selected?.pageId} selectedSpaceId={selected?.spaceId} />
    {error ? <p className="mt-3 text-sm text-[color:var(--danger-text)]" role="alert">{t('workbook.progressSaveError')}</p> : null}
  </Dialog>
}
