import { customThemeColour, customThemeNavigation, type CustomThemeUpload } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useThemeUpload } from '../../../components/features/settings/UploadThemeDialog'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminDrawing, AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { saveDownloadBlob } from '../../../lib/uploads'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useColourChoices } from '../../settings/appearance/ColoursPanel'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { readAdminFile } from './AdminFile'
import { swatch, usePaintedPictures } from './drawings'

export function Colours(frame: AccountFrame) {
  const { t, choices, chosen, setTheme, canManage, settings, setScope, scope, updateDefault, defaults, label, removable,
    defaultTheme, hasOrganizationTheme, operations, deleting, setDeleting, error } = useColourChoices()
  const open = useOpenRoute()
  const [adding, show] = useState(false)
  const items: AdminItem[] = [...frame.items, { id: 'choose', kind: 'row',
    label: t('appearance.theme.choose'), detail: t('appearance.theme.chooseDescription') }]
  for (const choice of choices) {
    items.push({ id: 'theme-' + choice.value, kind: 'row', label: choice.label, ...swatch(choice.colors),
      meta: choice.value === chosen ? '✓' : undefined, run: () => setTheme(choice.value) })
  }
  let sheet: AdminSheet | undefined
  if (settings && canManage) {
    items.push({ id: 'upload', kind: 'button', label: t('appearance.custom.upload'), run: () => show(true) })
    if (adding) return <Upload {...frame} items={items} close={() => show(false)} canManageTeam={settings.canManageTeam}
      canManageOrganization={settings.canManageOrganization} />
    if (operations.changeDefault.isPending) items.push({ id: 'saving', kind: 'loading' })
    else {
      if (settings.canManageOrganization && settings.canManageTeam) {
        items.push({ id: 'scope', kind: 'chips', label: t('appearance.custom.defaultFor'), selected: scope, choices: [
          { id: 'team', label: t('appearance.custom.thisTeam'), run: () => setScope('team') },
          { id: 'organization', label: t('appearance.custom.organization'), run: () => setScope('organization') },
        ] })
      }
      const current = scope === 'team' ? settings.teamDefault : settings.organizationDefault
      items.push({ id: 'default', kind: 'select', label: t('appearance.theme.defaultTheme'), selected: current ?? 'auto',
        choices: [{ id: 'auto', run: () => void updateDefault(''),
          label: t(scope === 'team' ? 'appearance.custom.inherit' : 'appearance.custom.builtInDefault') },
        ...defaults.map(({ id, custom }) => ({ id, label: label(id, custom), run: () => void updateDefault(id) }))] })
    }
    if (error) items.push({ id: 'theme-error', kind: 'notice', label: error, tone: 'danger' })
    for (const { id, custom } of removable) {
      if (!custom) continue
      items.push({ id: 'remove-' + id, kind: 'row', label: t('appearance.custom.deleteLabel', { name: custom.manifest.name }),
        detail: t(custom.scope === 'organization' ? 'appearance.custom.organization' : 'appearance.custom.thisTeam'),
        meta: defaultTheme === id ? t('appearance.default') : undefined, danger: true,
        run: () => { operations.remove.reset(); setDeleting(custom) } })
    }
    const target = removable.find(({ custom }) =>
      custom?.id === deleting?.id && custom?.scope === deleting?.scope)?.custom
    if (target) {
      const { remove } = operations
      const close = () => { if (!remove.isPending) setDeleting(null) }
      const body: AdminItem[] = [{ id: 'warning', kind: 'notice', label: t('appearance.custom.deleteConsequence') }]
      if (remove.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger',
        label: formErrorMessage(remove.error, t('appearance.custom.failed')) })
      body.push({ id: 'delete', kind: 'button', label: t('appearance.custom.delete'), primary: true, danger: true,
        disabled: remove.isPending, run: () => remove.mutate(target, { onSuccess: () => setDeleting(null) }) },
      { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: remove.isPending, run: close })
      sheet = { title: t('appearance.custom.deleteTitle', { name: target.manifest.name }), close, items: body }
    }
    if (settings.canManageOrganization) items.push({ id: 'organisation', kind: 'row',
      label: t(hasOrganizationTheme ? 'appearance.editOrganisationTheme' : 'appearance.setupOrganisationTheme'),
      run: () => void open('/admin/organisation?tab=appearance') })
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}

// The native tile fills a square. Fit the complete marks on the theme's own sidebar
// colour first, so even a wide wordmark is visible and a transparent logo has contrast.
function themeTile(preview: CustomThemeUpload): AdminDrawing | undefined {
  if (!preview.logos) return
  const { organization, team } = preview.logos
  const paired = !!(team && organization)
  const layers: AdminDrawing['layers'] = [{ x: 0, y: 0, width: 160, height: 160,
    fill: customThemeColour(customThemeNavigation(preview.manifest).colors.rail) }]
  for (const logo of [team, organization]) {
    if (!logo) continue
    const height = paired || logo === team ? 64 : 128
    const centre = paired ? (logo === team ? 46 : 114) : 80
    layers.push({ x: 8, y: centre - height / 2, width: 144, height, image: 'data:image/png;base64,' + logo.data })
  }
  return { size: 160, layers }
}

type UploadProps = AccountFrame & { canManageTeam: boolean; canManageOrganization: boolean; close: () => void }

function Upload({ close, canManageTeam, canManageOrganization, ...frame }: UploadProps) {
  const { t } = useTranslation('settings')
  const content = useTeamContentContext()
  const [attempt, read] = useState<string>()
  const [downloading, wait] = useState(false)
  const { operations, choose, submit, error, setError, reading, preview, manifest, scope,
    setScope, makeDefault, setMakeDefault } = useThemeUpload(canManageTeam, canManageOrganization, close)
  const marks = useMemo(() => {
    const tile = preview && themeTile(preview)
    return tile ? { tile } : null
  }, [preview])
  const { tile } = usePaintedPictures(marks)
  const busy = operations.upload.isPending || !!attempt || reading || downloading
  const example = async () => {
    wait(true)
    setError('')
    try {
      const result = await operations.example()
      const bytes = Uint8Array.from(atob(result.archive), character => character.charCodeAt(0))
      await saveDownloadBlob(new Blob([bytes], { type: 'application/zip' }), 'nessie-theme-example.zip', content)
    } catch { setError(t('appearance.custom.failed')) } finally { wait(false) }
  }
  const items: AdminItem[] = [
    { id: 'archive', kind: 'themeArchive', label: t('appearance.custom.zip'), detail: t('appearance.custom.tooLarge'),
      disabled: busy, error: t('appearance.custom.failed'), selected: attempt, run: receipt => {
        if (!receipt || typeof receipt !== 'object') return
        if ('picked' in receipt && !busy) {
          void choose(undefined)
          if (receipt.picked === true) read(crypto.randomUUID())
          else setError(t('appearance.custom.failed'))
        }
        if (!attempt || !('attempt' in receipt) || receipt.attempt !== attempt) return
        read(undefined)
        const file = readAdminFile(receipt, 'themeArchive')
        if (file) void choose(file)
        else setError(t('appearance.custom.failed'))
      } },
    { id: 'example', kind: 'button', label: t('appearance.custom.example'), disabled: busy, run: () => void example() },
  ]
  if (manifest) {
    const colors = customThemeNavigation(manifest).colors
    items.push({ id: 'manifest', kind: 'row', label: manifest.name,
      ...swatch([colors.rail, colors.accent, colors.tx].map(value => customThemeColour(value))) })
    if (tile) items.push({ id: 'logos', kind: 'imagePreview', label: manifest.name,
      drawing: tile.drawing, value: tile.portrait?.split(',')[1] })
  }
  if (!busy) {
    if (canManageOrganization && canManageTeam) items.push({ id: 'target', kind: 'chips',
      label: t('appearance.custom.scope'), selected: scope, choices: [
        { id: 'team', label: t('appearance.custom.thisTeam'), run: () => setScope('team') },
        { id: 'organization', label: t('appearance.custom.organization'), run: () => setScope('organization') },
      ] })
    items.push({ id: 'make-default', kind: 'switchRow', label: t('appearance.custom.makeDefault'), checked: makeDefault,
      run: () => setMakeDefault(!makeDefault) })
  } else if (reading || attempt) items.push({ id: 'reading', kind: 'loading', label: t('appearance.custom.reading') })
  if (error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: error })
  const dismiss = () => { if (!operations.upload.isPending) close() }
  items.push({ id: 'submit', kind: 'button', primary: true, disabled: busy || !manifest, run: () => void submit(),
    label: t(operations.upload.isPending ? 'appearance.custom.uploading' : 'appearance.custom.submit') },
  { id: 'cancel', kind: 'button', disabled: operations.upload.isPending, label: t('common.cancel'), run: dismiss })
  return <AdminContent {...frame} sheet={{ title: t('appearance.custom.upload'), close: dismiss, items }} />
}
