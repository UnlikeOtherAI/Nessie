import { useEffect, useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { customThemeNavigation, customThemeColour, type CustomThemeUpload } from '@nessie/schemas'
import { Dialog } from '../../shared/Dialog'
import { Input, Select } from '../../shared/FormControls'
import { SwitchRow } from '../../shared/SwitchRow'
import { Notice } from '../../primitives/Notice'
import { ThemeLogo } from '../../primitives/ThemeLogo'
import { useThemeOperations } from '../../../facades/organization/themes'

export const useThemeUpload = (canManageTeam: boolean, canManageOrganization: boolean, onClose: () => void) => {
  const { t } = useTranslation('settings')
  const operations = useThemeOperations()
  const [scope, setScope] = useState<'team' | 'organization'>(canManageTeam ? 'team' : 'organization')
  const allowed = scope === 'team' ? canManageTeam : canManageOrganization
  const [makeDefault, setMakeDefault] = useState(false)
  const [archive, setArchive] = useState<string | null>(null)
  const [preview, setPreview] = useState<CustomThemeUpload | null>(null)
  const manifest = preview?.manifest
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const generation = useRef(0)
  const choose = async (file: File | undefined) => {
    const current = ++generation.current
    setArchive(null); setPreview(null); setError('')
    setReading(false)
    if (!file) return
    if (file.size > 128 * 1024) { setError(t('appearance.custom.tooLarge')); return }
    setReading(true)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const encoded = btoa(Array.from(bytes, (value) => String.fromCharCode(value)).join(''))
      const parsed = await operations.preview(encoded)
      if (generation.current === current) { setArchive(encoded); setPreview(parsed) }
    } catch (failure) {
      if (generation.current === current) setError(failure instanceof Error ? failure.message : t('appearance.custom.failed'))
    } finally { if (generation.current === current) setReading(false) }
  }
  const submit = async () => {
    if (!allowed || !archive || reading || operations.upload.isPending) return
    setError('')
    try { await operations.upload.mutateAsync({ archive, scope, makeDefault }); onClose() }
    catch (failure) { setError(failure instanceof Error ? failure.message : t('appearance.custom.failed')) }
  }
  return { t, operations, choose, submit, error, setError, reading, preview, manifest, scope, allowed,
    setScope, makeDefault, setMakeDefault }
}

export const UploadThemeDialog = ({ open, onClose, canManageOrganization, canManageTeam }: {
  open: boolean; onClose: () => void; canManageOrganization: boolean; canManageTeam: boolean
}) => {
  const { t, operations, choose, submit, error, setError, reading, preview, manifest, scope, allowed,
    setScope, makeDefault, setMakeDefault } = useThemeUpload(canManageTeam, canManageOrganization, onClose)
  // Losing the selected destination must never redirect a reviewed theme
  // or its Make default choice to another audience.
  const withdrawn = open && !allowed && !operations.upload.isPending
  useEffect(() => {
    if (withdrawn) onClose()
  }, [onClose, withdrawn])
  if (withdrawn) return null
  const example = async () => {
    try {
      const response = await operations.example()
      const bytes = Uint8Array.from(atob(response.archive), (value) => value.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
      const link = document.createElement('a')
      link.href = url; link.download = 'nessie-theme-example.zip'; link.click()
      URL.revokeObjectURL(url)
    } catch (failure) { setError(failure instanceof Error ? failure.message : t('appearance.custom.failed')) }
  }
  return <Dialog dismissDisabled={operations.upload.isPending} onClose={onClose} open={open} title={t('appearance.custom.upload')}>
    <div className="grid gap-4">
      <div>
        <label className="block text-sm" htmlFor="custom-theme-file">{t('appearance.custom.zip')}</label>
        <Input accept=".zip,application/zip" className="mt-2 block w-full min-w-0" id="custom-theme-file"
          onChange={(event) => { void choose(event.target.files?.[0]) }} type="file" disabled={operations.upload.isPending} />
        <button className="mt-2 text-sm text-[color:var(--lnk)] hover:underline" onClick={() => { void example() }} type="button">
          {t('appearance.custom.example')}
        </button>
      </div>
      {preview?.logos ? <div className="flex flex-wrap items-center gap-2">
        <ThemeLogo theme={preview} /><ThemeLogo theme={preview} kind="team" />
      </div> : null}
      {manifest ? <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="break-words font-semibold">{manifest.name}</span>
        <span aria-hidden="true" className="flex shrink-0 gap-1">{(['rail', 'accent', 'tx'] as const).map((key) =>
          <span className="h-3 w-3 rounded-full" key={key}
            style={{ background: customThemeColour(customThemeNavigation(manifest).colors[key]) }} />)}</span>
      </div> : null}
      {canManageTeam && canManageOrganization ? <label className="grid gap-2 text-sm">{t('appearance.custom.scope')}
        <Select value={scope} disabled={operations.upload.isPending}
          onChange={(event) => setScope(event.target.value === 'team' ? 'team' : 'organization')}>
          {canManageTeam ? <option value="team">{t('appearance.custom.thisTeam')}</option> : null}
          {canManageOrganization ? <option value="organization">{t('appearance.custom.organization')}</option> : null}
        </Select>
      </label> : null}
      <SwitchRow checked={makeDefault} disabled={operations.upload.isPending}
        label={t('appearance.custom.makeDefault')} onChange={setMakeDefault} />
      {error ? <Notice role="alert" tone="danger" className="whitespace-pre-wrap">{error}</Notice> : null}
      {reading ? <p className="text-sm" role="status">{t('appearance.custom.reading')}</p> : null}
      <div className="flex justify-end gap-2" aria-busy={operations.upload.isPending}>
        <button className="admin-button admin-button-secondary" disabled={operations.upload.isPending}
          onClick={onClose} type="button">{t('appearance.custom.cancel')}</button>
        <button className="admin-button admin-button-primary" disabled={!manifest || reading || operations.upload.isPending}
          onClick={() => { void submit() }} type="button">
          {t(operations.upload.isPending ? 'appearance.custom.uploading' : 'appearance.custom.submit')}
        </button>
      </div>
    </div>
  </Dialog>
}
