import { customThemeColour, customThemeNavigation, type CustomThemeUpload } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useThemeUpload } from '../../../components/features/settings/UploadThemeDialog'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { saveDownloadBlob } from '../../../lib/uploads'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useColourChoices } from '../../settings/appearance/ColoursPanel'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { readAdminFile } from './AdminFile'

// Render the same palette as the theme picker into the list's small image slot.
export function swatch(colors?: readonly (string | undefined)[]) {
  if (!colors?.[0]) return
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const pen = canvas.getContext('2d')
  if (!pen) return
  pen.fillStyle = colors[0]
  pen.fillRect(0, 0, 64, 64)
  pen.fillStyle = colors[3] ?? colors[0]
  pen.fillRect(20, 0, 44, 64)
  pen.fillStyle = colors[2] ?? colors[0]
  pen.fillRect(26, 18, 26, 4)
  pen.fillRect(26, 26, 16, 4)
  pen.fillStyle = colors[1] ?? colors[0]
  pen.fillRect(26, 36, 24, 10)
  return canvas.toDataURL()
}

export function Colours(frame: AccountFrame) {
  const { t, choices, chosen, setTheme, canManage, settings, setScope, scope, updateDefault, defaults, label, removable,
    defaultTheme, hasOrganizationTheme, operations, deleting, setDeleting, error } = useColourChoices()
  const open = useOpenRoute()
  const [adding, show] = useState(false)
  const items: AdminItem[] = [...frame.items, { id: 'choose', kind: 'row',
    label: t('appearance.theme.choose'), detail: t('appearance.theme.chooseDescription') }]
  for (const choice of choices) {
    const portrait = swatch(choice.colors)
    items.push({ id: 'theme-' + choice.value, kind: 'row', label: choice.label, avatar: !!portrait, portrait,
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
async function themeTile(preview: CustomThemeUpload) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 160
  const pen = canvas.getContext('2d')
  if (!pen || !preview.logos) return
  pen.fillStyle = customThemeColour(customThemeNavigation(preview.manifest).colors.rail)
  pen.fillRect(0, 0, canvas.width, canvas.height)
  const { organization, team } = preview.logos
  const paired = !!(team && organization)
  for (const logo of [team, organization]) {
    if (!logo) continue
    const image = new Image()
    image.src = 'data:image/png;base64,' + logo.data
    await image.decode()
    const scale = Math.min(144 / image.naturalWidth, (paired || logo === team ? 64 : 128) / image.naturalHeight)
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    const centre = paired ? (logo === team ? 46 : 114) : 80
    pen.drawImage(image, (canvas.width - width) / 2, centre - height / 2, width, height)
  }
  return canvas.toDataURL('image/png').split(',')[1]
}

function useThemeTile(preview: CustomThemeUpload | null) {
  const [tile, setTile] = useState<{ preview: CustomThemeUpload; value: string }>()
  useEffect(() => {
    if (!preview?.logos) return
    let active = true
    void themeTile(preview).then(value => {
      if (active && value) setTile({ preview, value })
    }).catch(() => { /* The palette remains available if a logo cannot be decoded. */ })
    return () => { active = false }
  }, [preview])
  return tile && tile.preview === preview ? tile.value : undefined
}

type UploadProps = AccountFrame & { canManageTeam: boolean; canManageOrganization: boolean; close: () => void }

function Upload({ close, canManageTeam, canManageOrganization, ...frame }: UploadProps) {
  const { t } = useTranslation('settings')
  const content = useTeamContentContext()
  const [attempt, read] = useState<string>()
  const [downloading, wait] = useState(false)
  const { operations, choose, submit, error, setError, reading, preview, manifest, scope,
    setScope, makeDefault, setMakeDefault } = useThemeUpload(canManageTeam, canManageOrganization, close)
  const tile = useThemeTile(preview)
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
    items.push({ id: 'manifest', kind: 'row', label: manifest.name, avatar: true,
      portrait: swatch([colors.rail, colors.accent, colors.tx].map(value => customThemeColour(value))) })
    if (tile) items.push({ id: 'logos', kind: 'imagePreview', label: manifest.name, value: tile })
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
