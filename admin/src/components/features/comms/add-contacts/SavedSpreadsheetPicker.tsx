import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { importErrorKey } from '../../../../facades/comms-customer-imports/errors'
import { useImportSources } from '../../../../facades/comms-customer-imports/useCustomerImport'
import { FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import type { SavedSpreadsheet } from './useImportChoice'

/**
 * A spreadsheet already saved in Documents, as the source instead of an
 * upload: one exact saved version the person may read. Search narrows the
 * list; the line under the choice says when that version was saved, because
 * later edits are not part of it.
 */
export const SavedSpreadsheetPicker = ({ disabled = false, onChange, scope, value }: {
  disabled?: boolean
  onChange: (saved: SavedSpreadsheet | null) => void
  scope: string
  value: SavedSpreadsheet | null
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const [query, setQuery] = useState('')
  const sources = useImportSources(scope, query, true)
  const rows = sources.isSuccess ? sources.data.pages.flatMap((page) => page.sources) : []
  const chosen = rows.find((row) => row.versionId === value?.versionId)
  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language)
  return (
    <div className="grid gap-3">
      <FormField label={t('import.documentSearch')}>
        <Input
          disabled={disabled}
          onChange={(event) => { setQuery(event.target.value); onChange(null) }}
          type="search"
          value={query}
        />
      </FormField>
      <FormField
        help={chosen ? t(chosen.native ? 'import.nativeSaved' : 'import.saved', {
          filename: chosen.filename, time: when(chosen.savedAt),
        }) : t('import.savedHint')}
        label={t('import.document')}
        required
      >
        <Select
          disabled={disabled || sources.isLoading}
          onChange={(event) => {
            const row = rows.find((entry) => entry.versionId === event.target.value)
            onChange(row ? { pageId: row.pageId, title: row.title, versionId: row.versionId } : null)
          }}
          value={chosen?.versionId ?? ''}
        >
          <option value="">{t('import.chooseDocument')}</option>
          {rows.map((row) => (
            <option key={row.versionId} value={row.versionId}>{row.title} · {when(row.savedAt)}</option>
          ))}
        </Select>
      </FormField>
      {sources.hasNextPage ? (
        <button
          className="admin-button admin-button-secondary justify-self-start"
          disabled={sources.isFetchingNextPage}
          onClick={() => void sources.fetchNextPage()}
          type="button"
        >
          {t('import.moreSources')}
        </button>
      ) : null}
      {sources.isLoading ? <p className="text-sm text-[color:var(--tx3)]" role="status">{t('import.loadingSources')}</p> : null}
      {sources.isError ? (
        <>
          <FormError>{t(importErrorKey(sources.error))}</FormError>
          <button
            className="admin-button admin-button-secondary justify-self-start"
            onClick={() => void sources.refetch()}
            type="button"
          >
            {t('import.retry')}
          </button>
        </>
      ) : null}
      {!sources.isLoading && !sources.isError && rows.length === 0
        ? <p className="text-sm text-[color:var(--tx3)]">{t('import.noSources')}</p> : null}
    </div>
  )
}
