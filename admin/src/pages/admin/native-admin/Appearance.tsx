import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigationStyleSetting } from '../../../facades/auth/hooks'
import { requestNativeAppIcon, useNativeAppIcon } from '../../../facades/native-app-icon'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { readNativeShellInfo } from '../../../lib/native-shell'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useFontScale } from '../../../providers/FontScaleProvider'
import { APPEARANCE_TABS } from '../../settings/AppearancePage'
import { useSectionsPanel } from '../../settings/appearance/SectionsPanel'
import { AdminContent } from './AdminContent'
import type { AccountFrame } from './AccountSection'
import { Colours } from './AppearanceColours'
import { Portraits } from './AppearancePortraits'

export default function Appearance({ publish }: AdminPublisher) {
  const { t } = useTranslation('settings')
  const [tab, select] = useTabParam('tab', APPEARANCE_TABS, 'colours')
  const title = t('appearance.title')
  const items: AdminItem[] = [{ id: 'tabs', kind: 'tabs', label: title, selected: tab,
    choices: APPEARANCE_TABS.map(id => ({ id, label: t(`appearance.tabs.${id}`), run: () => select(id) })) }]
  const frame = { publish, title, items }
  if (tab === 'colours') return <Colours {...frame} />
  if (tab === 'sections') return <Sections {...frame} />
  if (tab === 'portraits') return <Portraits {...frame} />
  return <Styles {...frame} />
}

function Styles(frame: AccountFrame) {
  const { t } = useTranslation('settings')
  const { style, setStyle, saved, saveFailed, saving } = useNavigationStyleSetting()
  const { fontScale, scales, setFontScale } = useFontScale()
  const { available, icon } = useNativeAppIcon()
  const items: AdminItem[] = [...frame.items,
    { id: 'navigation', kind: 'select', label: t('appearance.navigationStyle.title'), selected: style,
      choices: (['classic', 'tree'] as const).map(id => ({ id, label: t(`appearance.navigationStyle.${id}`),
        run: () => setStyle(id) })) },
    { id: 'navigation-hint', kind: 'notice',
      label: t(style === 'tree' ? 'appearance.navigationStyle.treeHint' : 'appearance.navigationStyle.classicHint') }]
  if (saveFailed) items.push({ id: 'navigation-error', kind: 'notice', tone: 'danger',
    label: t('appearance.navigationStyle.saveFailed') })
  else if (saved && !saving) items.push({ id: 'navigation-saved', kind: 'notice', tone: 'success',
    label: t('appearance.navigationStyle.saved') })
  items.push({ id: 'text', kind: 'chips', label: t('appearance.textSize.title'), selected: fontScale,
    choices: scales.map(({ id }) => ({ id, label: t(`appearance.textSizes.${id}.label`),
      run: () => setFontScale(id) })) },
  { id: 'text-hint', kind: 'notice', label: t('appearance.textSize.description') },
  { id: 'icon-hint', kind: 'row', label: t('appearance.appIcon.title'),
    detail: t(available ? 'appearance.appIcon.description' : 'appearance.appIcon.availableInApp') })
  if (available) items.push({ id: 'icon', kind: 'chips', label: t('appearance.appIcon.title'), selected: icon,
    choices: (['dark', 'light'] as const).map(id => ({ id, label: t(`appearance.appIcon.${id}`),
      run: () => requestNativeAppIcon(id) })) })
  return <AdminContent {...frame} items={items} />
}

function Sections(frame: AccountFrame) {
  const { t, label, managesPeople, projectsAllowed, preferences, isError, refetch, adding, setAdding, rows,
    loadingProjects, busy, move, available, add, remove } = useSectionsPanel()
  const { t: common } = useTranslation('common')
  const [search, filter] = useState('')
  const open = useOpenRoute()
  const items: AdminItem[] = [...frame.items, { id: 'intro', kind: 'notice', label: t('appearance.sections.description') }]
  if (managesPeople) items.push({ id: 'people', kind: 'button', label: t('team.openPeople'),
    run: () => void open('/admin/people') })
  if (!readNativeShellInfo()?.navigationTabs) {
    items.push({ id: 'update', kind: 'notice', label: t('appearance.sections.nativeUpdate') })
  }
  if (loadingProjects || preferences.saving) items.push({ id: 'pending', kind: 'loading' })
  if (projectsAllowed && isError) items.push(
    { id: 'load-error', kind: 'notice', tone: 'danger', label: t('appearance.sections.loadFailed') },
    { id: 'load-again', kind: 'button', label: t('common.retry'), run: () => void refetch() })
  if (preferences.error) items.push(
    { id: 'save-error', kind: 'notice', tone: 'danger', label: t('appearance.sections.saveFailed') },
    { id: 'retry', kind: 'button', label: t('common.retry'), run: preferences.retry })
  else if (preferences.saved) items.push({ id: 'saved', kind: 'notice', tone: 'success', label: common('autosave.saved') })
  const title = t('appearance.sections.addProject')
  if (projectsAllowed && available.length) items.push({ id: 'add', kind: 'button', label: title, disabled: busy,
    run: () => { filter(''); setAdding(true) } })
  else if (projectsAllowed && !busy) items.push({ id: 'all', kind: 'notice', label: t('appearance.sections.allProjectsAdded') })
  rows.forEach((row, index) => {
    const name = label(row.id, row.label)
    const choices: { id: string; label: string; run: () => void; danger?: boolean }[] = []
    if (index) choices.push({ id: 'up', label: t('appearance.sections.moveUp', { name }),
      run: () => move(index, index - 1) })
    if (index < rows.length - 1) choices.push({ id: 'down', label: t('appearance.sections.moveDown', { name }),
      run: () => move(index, index + 1) })
    if (row.section) choices.push({ id: 'remove', label: t('appearance.sections.remove', { name }), danger: true,
      run: () => remove(row.id) })
    items.push({ id: 'section-' + row.id, kind: 'row', label: name, choices: busy ? undefined : choices })
  })
  if (!adding || !projectsAllowed || busy) return <AdminContent {...frame} items={items} />
  const close = () => setAdding(false)
  const matching = available.filter(project => project.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const body: AdminItem[] = [{ id: 'search', kind: 'field', form: 'filter', label: t('appearance.sections.searchProjects'),
    value: search, run: values => filter(values.search!) }]
  if (!matching.length) body.push({ id: 'none', kind: 'empty', label: t('appearance.sections.noProjects') })
  for (const { id, name } of matching) body.push({ id, kind: 'row', label: name,
    detail: t('appearance.sections.addShortcut'), run: () => add(id) })
  body.push({ id: 'cancel', kind: 'button', label: t('common.cancel'), run: close })
  return <AdminContent {...frame} items={items} sheet={{ title, close, items: body }} />
}
