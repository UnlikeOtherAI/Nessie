import { COMMS_CUSTOMER_IMPORT_LIMITS, type CommsCustomerImportCreate } from '@nessie/schemas'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { importErrorKey } from '../../../../facades/comms-customer-imports/errors'
import { useImportSources } from '../../../../facades/comms-customer-imports/useCustomerImport'
import { Checkbox } from '../../../primitives/Checkbox'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { EmptyState } from '../../../shared/EmptyState'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

const readFile = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('FILE_READ_FAILED'))
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
  reader.readAsDataURL(file)
})

export const ImportSourceStep = ({ busy, initialTeam, onClose, onCreate, scope }: {
  busy: boolean
  initialTeam: string
  onClose: () => void
  onCreate: (input: CommsCustomerImportCreate) => Promise<void>
  scope: string
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const authorities = useCustomerAuthorities()
  const teams = (authorities.data?.teams ?? []).filter((team) =>
    authorities.data?.authorities.some((authority) => authority.teamId === team.id))
  const [selectedTeam, setSelectedTeam] = useState(initialTeam)
  const teamId = teams.some((team) => team.id === selectedTeam) ? selectedTeam : teams.length === 1 ? teams[0]?.id ?? '' : ''
  const [kind, setKind] = useState<'upload' | 'document'>('upload')
  const [file, setFile] = useState<File | null>(null)
  const [query, setQuery] = useState('')
  const sources = useImportSources(scope, query, kind === 'document')
  const savedSources = sources.isSuccess ? sources.data.pages.flatMap((page) => page.sources) : []
  const [versionId, setVersionId] = useState('')
  const source = savedSources.find((row) => row.versionId === versionId)
  const [confirmed, setConfirmed] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const pending = busy || reading

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending || !teamId || !confirmed) return
    setError('')
    if (kind === 'document') {
      if (!source) { setError('import.chooseSource'); return }
      await onCreate({ teamId, destinationConfirmed: true,
        source: { kind, pageId: source.pageId, versionId: source.versionId } })
      return
    }
    if (!file) { setError('import.chooseSource'); return }
    if (file.size > COMMS_CUSTOMER_IMPORT_LIMITS.bytes) { setError('import.errors.limits'); return }
    if (file.size === 0) { setError('import.errors.empty'); return }
    setReading(true)
    try {
      await onCreate({ teamId, destinationConfirmed: true,
        source: { kind, filename: file.name, contentBase64: await readFile(file) } })
    } catch {
      setError('import.errors.source')
    } finally {
      setReading(false)
    }
  }

  if (authorities.isLoading) return <p role="status">{t('import.loadingTeams')}</p>
  if (authorities.isError) return (
    <EmptyState action={(
      <button className="admin-button admin-button-secondary" onClick={() => void authorities.refetch()} type="button">
        {t('import.retry')}
      </button>
    )}>{t('import.errors.teams')}</EmptyState>
  )
  if (!teams.length) return (
    <EmptyState action={authorities.data?.teams.some((team) => team.canConfigure)
      ? <Link className="admin-button admin-button-secondary" onClick={onClose}
        to="/comms/crm-settings">{t('import.setUp')}</Link> : undefined}
    >{t(authorities.data?.teams.some((team) => team.canConfigure) ? 'import.noCrm' : 'import.askAdmin')}</EmptyState>
  )

  return (
    <form className="grid min-w-0 gap-4" onSubmit={(event) => void submit(event)}>
      {/* One team is the only destination: the consent line below names it. */}
      {teams.length > 1 ? (
        <FormField label={t('import.team')} required>
          <Select disabled={pending}
            onChange={(event) => { setSelectedTeam(event.target.value); setConfirmed(false) }} value={teamId}>
            <option value="">{t('import.chooseTeam')}</option>
            {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </Select>
        </FormField>
      ) : null}
      <ChoiceGroup label={t('import.sourceKind')} labelHidden options={[
        { value: 'upload', label: t('import.upload'), disabled: pending },
        { value: 'document', label: t('import.documents'), disabled: pending },
      ]} onChange={(value) => { setKind(value); setConfirmed(false) }} value={kind} />
      {kind === 'upload' ? (
        <FormField help={t('import.limits', {
          megabytes: COMMS_CUSTOMER_IMPORT_LIMITS.bytes / 1024 / 1024,
          rows: COMMS_CUSTOMER_IMPORT_LIMITS.rows, columns: COMMS_CUSTOMER_IMPORT_LIMITS.columns,
          sheets: COMMS_CUSTOMER_IMPORT_LIMITS.sheets,
        })} label={t('import.file')} required>
          <Input accept=".xlsx,.xls,.xlsm,.xlsb,.ods,.csv,.tsv,.txt" disabled={pending}
            onChange={(event) => { setFile(event.target.files?.[0] ?? null); setConfirmed(false) }} type="file" />
        </FormField>
      ) : (
        <>
          <FormField label={t('import.documentSearch')}>
            <Input disabled={pending} onChange={(event) => { setQuery(event.target.value); setVersionId(''); setConfirmed(false) }}
              type="search" value={query} />
          </FormField>
          <FormField help={source ? t(source.native ? 'import.nativeSaved' : 'import.saved', {
            time: new Date(source.savedAt).toLocaleString(i18n.language), filename: source.filename,
          }) : t('import.savedHint')} label={t('import.document')} required>
            <Select disabled={pending || sources.isLoading} onChange={(event) => {
              setVersionId(event.target.value); setConfirmed(false)
            }} value={versionId}>
              <option value="">{t('import.chooseDocument')}</option>
              {savedSources.map((row) => (
                <option key={row.versionId} value={row.versionId}>
                  {row.title} · {new Date(row.savedAt).toLocaleString(i18n.language)}
                </option>
              ))}
            </Select>
          </FormField>
          {sources.hasNextPage ? <button className="admin-button admin-button-secondary justify-self-start"
            disabled={sources.isFetchingNextPage} onClick={() => void sources.fetchNextPage()} type="button">
            {t('import.moreSources')}
          </button> : null}
          {sources.isLoading ? <p role="status">{t('import.loadingSources')}</p> : null}
          {sources.isError ? <>
            <FormError>{t(importErrorKey(sources.error))}</FormError>
            <button className="admin-button admin-button-secondary justify-self-start"
              onClick={() => void sources.refetch()} type="button">{t('import.retry')}</button>
          </> : null}
          {!sources.isLoading && !sources.isError && savedSources.length === 0
            ? <p className="text-sm text-[color:var(--tx3)]">{t('import.noSources')}</p> : null}
        </>
      )}
      {teamId ? <Checkbox checked={confirmed} disabled={pending || (kind === 'upload' ? !file : !source)}
        label={t('import.destinationConsent', { team: teams.find((team) => team.id === teamId)?.name ?? '' })}
        onChange={setConfirmed} /> : null}
      <FormError>{error ? t(error) : undefined}</FormError>
      <FormActions>
        <button className="admin-button admin-button-primary" disabled={pending || !teamId || !confirmed} type="submit">
          {t(pending ? 'import.reading' : 'import.continue')}
        </button>
      </FormActions>
    </form>
  )
}
