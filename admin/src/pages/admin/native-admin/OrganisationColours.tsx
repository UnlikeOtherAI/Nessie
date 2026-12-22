import { normaliseHex } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOrganizationAppearance } from '../../settings/organization/OrganizationAppearancePage'
import { useThemeChecks } from '../../settings/organization/ThemeChecks'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { swatch } from './AppearanceColours'

type Colour = 'accent' | 'surface' | 'sidebar'
const key = (color: Colour) => 'organization.' + (color === 'surface' ? 'background' : color)
const sample = (value: string) => swatch([value, value, value, value])

export function OrganisationColours(frame: AccountFrame) {
  const { t, organization, saved, draft, deriveSidebar, setDeriveSidebar, evaluated, update,
    refusal, autosave, confirmingRemove, setConfirmingRemove, remove } = useOrganizationAppearance()
  const checks = useThemeChecks(evaluated)
  const { t: common } = useTranslation('common')
  const [editing, edit] = useState<Colour>()
  const [value, change] = useState('')
  const tokens = evaluated.tokens
  const context = { organization: organization?.name ?? t('organization.organisation') }
  const items: AdminItem[] = [...frame.items, { id: 'preview', kind: 'row', label: t('appearance.theme.title'),
    avatar: true, portrait: swatch([tokens.sb, tokens.accent, tokens.tx, tokens.main]),
    detail: t('organization.themeDescription', context) }]
  if (!saved) items.push({ id: 'new-theme', kind: 'notice', label: t('organization.noTheme') })
  items.push({ id: 'appearance', kind: 'chips', label: t('organization.appearance'), selected: draft.appearance,
    choices: (['light', 'dark'] as const).map(id => ({ id, label: t('organization.' + id),
      run: () => update({ appearance: id }) })) },
  { id: 'appearance-hint', kind: 'notice', label: t('organization.appearanceHelp') })
  const colour = (id: Colour, color: string, disabled = false) => {
    items.push({ id, kind: 'row', label: t(key(id)), detail: t(key(id) + 'Help'), meta: color, avatar: true,
      portrait: sample(color), run: disabled ? undefined : () => { change(color); edit(id) } })
  }
  colour('accent', draft.accent)
  colour('surface', draft.surface)
  items.push({ id: 'derive', kind: 'switchRow', checked: deriveSidebar, label: t('organization.deriveSidebar'),
    run: () => { setDeriveSidebar(!deriveSidebar); update({ sidebar: deriveSidebar ? tokens.sb : null }) } })
  colour('sidebar', draft.sidebar ?? tokens.sb, deriveSidebar)
  const busy = autosave.state === 'saving'
  if (autosave.state === 'failed') items.push({ id: 'failed', kind: 'notice', tone: 'danger',
    label: refusal ?? common('autosave.failed') }, { id: 'retry', kind: 'button', label: common('retry'), run: autosave.retry })
  else if (autosave.state !== 'idle' && evaluated.valid) items.push({ id: 'saved', kind: 'notice',
    label: common('autosave.' + autosave.state) })
  items.push({ id: 'checks', kind: 'row', label: t('organization.checks.title') })
  checks.forEach((check, index) => {
    const ratio = check.ratio === undefined ? '' : ' · ' + (Math.round(check.ratio * 10) / 10) + ':1'
    items.push({ id: 'check-' + index, kind: 'notice', tone: check.tone,
      label: [check.label + ratio, check.detail].filter(Boolean).join('\n') })
  })
  if (saved) items.push({ id: 'remove', kind: 'button', label: t('organization.removeTheme'), danger: true,
    disabled: busy, run: () => setConfirmingRemove(true) })
  let sheet: AdminSheet | undefined
  if (saved && confirmingRemove) {
    const close = () => setConfirmingRemove(false)
    sheet = { title: t('organization.removeThemeTitle'), close, items: [
      { id: 'warning', kind: 'notice', label: t('organization.removeThemeConfirmation', context), tone: 'warning' },
      { id: 'confirm', kind: 'button', label: t('organization.removeTheme'), danger: true, disabled: busy, run: remove },
      { id: 'cancel', kind: 'button', label: common('cancel'), run: close },
    ] }
  } else if (editing) {
    const title = t(key(editing))
    const close = () => edit(undefined)
    const preview = normaliseHex(value)
    const controls: AdminItem[] = [{ id: 'hex', kind: 'field', form: 'colour', required: true, value,
      label: common('colourField.hexValueNamed', { label: title }), detail: t(key(editing) + 'Help'), placeholder: '#2563eb',
      run: values => change(values.hex ?? '') }]
    if (preview) controls.push({ id: 'sample', kind: 'row', label: preview, avatar: true, portrait: sample(preview) })
    controls.push({ id: 'apply', kind: 'submit', form: 'colour', label: t('organization.applyColour'),
      primary: true, disabled: !preview, run: values => {
        const color = normaliseHex(values.hex ?? '')
        if (color) { update({ [editing]: color }); close() }
      } },
    { id: 'cancel', kind: 'button', label: common('cancel'), run: close })
    sheet = { title, close, items: controls }
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}
