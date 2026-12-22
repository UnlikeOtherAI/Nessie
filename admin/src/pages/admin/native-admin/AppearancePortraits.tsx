import { AGENT_AVATAR_PRESETS, AGENT_AVATAR_STYLE_MAX_LENGTH } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentPortraitSettings } from '../../../components/features/agent-portraits/AgentPortraitsSettings'
import { usePortraitChoice } from '../../../components/features/agent-portraits/PortraitStylePanel'
import {
  PORTRAIT_CHOICES, PORTRAIT_EXAMPLES, portraitStyleName,
} from '../../../components/features/agent-portraits/portrait-styles'
import { useAdministratorContact } from '../../../components/shared/AdministratorContact'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

function usePortraitExamples() {
  const [images, show] = useState<Record<string, string>>({})
  useEffect(() => {
    let active = true
    const load = async (id: typeof AGENT_AVATAR_PRESETS[number]) => {
      const example = PORTRAIT_EXAMPLES[id][0]
      const image = new Image()
      image.src = example.src
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 96
      const context = canvas.getContext('2d')
      if (!context) return
      context.fillStyle = example.background
      context.fillRect(0, 0, 96, 96)
      context.drawImage(image, 0, 0, 96, 96)
      return [id, canvas.toDataURL()] as const
    }
    void Promise.all(AGENT_AVATAR_PRESETS.map(id => load(id).catch(() => undefined))).then(images => {
      if (active) show(Object.fromEntries(images.filter(entry => !!entry)))
    })
    return () => { active = false }
  }, [])
  return images
}

type Model = ReturnType<typeof useAgentPortraitSettings>

function useRedrawItems(model: Model): AdminItem[] {
  const { t } = useTranslation('settings')
  const { redraw, started, startRedraw, onRedraw, canManage } = model
  const summary = redraw.data
  const count = summary ? summary.free + summary.billed : 0
  if (!canManage || (!count && !started)) return []
  const items: AdminItem[] = [{ id: 'redraw', kind: 'row', label: t('portraits.redraw.title') }]
  if (started) items.push({ id: 'started', kind: 'notice',
    label: t('portraits.redraw.started', { count: count || started.billed + started.free }) })
  else if (summary) {
    items.push({ id: 'outdated', kind: 'row', label: t('portraits.redraw.outdated', { count }),
      detail: (['free', 'billed', 'uploaded'] as const).filter(key => summary[key] > 0)
        .map(key => t(`portraits.redraw.${key}`, { count: summary[key] })).join('\n') })
    if (startRedraw.isError) items.push({ id: 'redraw-error', kind: 'notice', tone: 'danger',
      label: t('portraits.redraw.failed') })
    items.push({ id: 'start', kind: 'button', disabled: startRedraw.isPending || redraw.isFetching,
      label: startRedraw.isPending ? t('portraits.redraw.starting') : t('portraits.redraw.action', { count }),
      run: onRedraw })
  }
  return items
}

export function Portraits(frame: AccountFrame) {
  const model = useAgentPortraitSettings()
  const { level, organisation, owner, changeLevel, changeOrganisation, contacts, canManage, levelSettings } = model
  const { t, style, customOpen, choose, draft, describe, autosave, teamName, inherits, lockReason, canFollow, follow } =
    usePortraitChoice({ level, organisation, owner, canManage,
      onLevelChange: changeLevel, onOrganisationChange: changeOrganisation })
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const contact = useAdministratorContact({ names: contacts })
  const examples = usePortraitExamples()
  const redraw = useRedrawItems(model)
  const pending = state(levelSettings, t('portraits.loadFailed'))
  const items: AdminItem[] = [...frame.items, { id: 'intro', kind: 'notice', label: t('portraits.description') }]
  if (pending || !style) return <AdminContent {...frame} items={[...items, ...(pending ?? [])]} />
  const editable = canManage && !lockReason
  const active = customOpen ? 'custom' : style.preset
  if (owner.kind === 'organisation') items.push({ id: 'location', kind: 'row',
    label: t('portraits.organisationOnlyTitle'), detail: t('portraits.organisationDescription') })
  else if (teamName) items.push({ id: 'location', kind: 'row', label: t('portraits.teamTitle', { team: teamName }),
    detail: lockReason ? t('portraits.teamLocked')
      : t(inherits ? 'portraits.teamInherits' : 'portraits.teamDescription', { team: teamName }) })
  if (!canManage || lockReason) items.push({ id: 'locked', kind: 'notice',
    label: lockReason ?? t('portraits.readerOnly') + ' ' + contact })
  for (const id of PORTRAIT_CHOICES) {
    const portrait = examples[id]
    items.push({ id, kind: 'row', label: portraitStyleName(id, t), avatar: !!portrait, portrait,
      meta: active === id ? '✓' : undefined, run: editable ? () => choose(id) : undefined })
  }
  if (customOpen) {
    if (editable) items.push({ id: 'description', kind: 'area', form: 'style', value: draft,
      label: t('portraits.customLabel'), placeholder: t('portraits.customPlaceholder'), limit: AGENT_AVATAR_STYLE_MAX_LENGTH,
      detail: draft.trim() || style.preset === 'custom' ? t('portraits.customHelp')
        : t('portraits.customHeld', { style: portraitStyleName(style, t) }), run: values => describe(values.description!) })
    else if (style.preset === 'custom') items.push({ id: 'description', kind: 'row',
      label: t('portraits.customLabel'), detail: style.custom })
  }
  if (canFollow && organisation?.style) items.push({ id: 'follow', kind: 'button',
    label: t('portraits.followOrganisation', { style: portraitStyleName(organisation.style, t) }), run: follow })
  if (autosave.state === 'failed') items.push({ id: 'save-error', kind: 'notice', tone: 'danger',
    label: t('portraits.saveFailed') }, { id: 'retry-save', kind: 'button', label: common('retry'), run: autosave.retry })
  else if (autosave.state === 'saved' || autosave.state === 'saving') items.push({ id: 'save', kind: 'notice',
    label: common(autosave.state === 'saving' ? 'autosave.saving' : 'autosave.saved') })
  if (autosave.state !== 'saving') items.push(...redraw)
  if (canManage && organisation) {
    const change = (preset: typeof AGENT_AVATAR_PRESETS[number] | null) =>
      autosave.save({ organisation: { locked: organisation.locked, style: preset ? { preset } : null } })
    const choices = [{ id: 'none', label: t('portraits.organisation.none'), run: () => change(null) },
      ...AGENT_AVATAR_PRESETS.map(id => ({ id, label: portraitStyleName(id, t), run: () => change(id) }))]
    if (organisation.style?.preset === 'custom') choices.push({ id: 'custom', label: portraitStyleName('custom', t),
      run: () => undefined })
    items.push({ id: 'organisation', kind: 'row', label: t('portraits.organisation.title'),
      detail: t('portraits.organisation.description') },
    { id: 'org-style', kind: 'select', label: t('portraits.organisation.style'),
      selected: organisation.style?.preset ?? 'none', choices },
    { id: 'lock', kind: 'switchRow', label: t('portraits.organisation.lock'), checked: organisation.locked,
      detail: t('portraits.organisation.lockDescription'), run: () => autosave.save({
        organisation: { ...organisation, locked: !organisation.locked },
      }) })
  }
  return <AdminContent {...frame} items={items} />
}
