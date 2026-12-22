import { AGENT_AVATAR_PRESETS, type AgentAvatarPreset } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type GeneratedAgentAvatar, useAgentAvatarChanges } from '../../../components/features/agents/useAgentAvatarChanges'
import { AGENT_PORTRAITS_PATH, portraitStyleInForce, portraitStyleName }
  from '../../../components/features/agent-portraits/portrait-styles'
import { SETTING_KEYS, settingFor, useScopedSettings } from '../../../facades/settings/hooks'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAccountSection } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'
import type { AgentView } from './AgentDetail'
import { PictureEditor } from './ProfilePicture'

export function AgentPortrait({ agent, frame, form, close, instructionsReadable }: AgentView & { close: () => void }) {
  const { t } = useTranslation('agents')
  const { t: settings } = useTranslation('settings')
  const { me } = useAuthSession()
  const open = useOpenRoute()
  const [prompt, describe] = useState('')
  const [preset, choose] = useState<AgentAvatarPreset | ''>('')
  const [preview, show] = useState<GeneratedAgentAvatar>()
  const style = useScopedSettings('user', [SETTING_KEYS.agentAvatarStyle], me?.context.teamId ?? null)
  const setting = settingFor(style.data, SETTING_KEYS.agentAvatarStyle)
  const current = portraitStyleInForce(setting)
  const locked = setting?.canEdit === false
  const actions = useAgentAvatarChanges(agent.id, { name: form.state.name, role: form.state.role.trim() || 'assistant',
    systemPrompt: instructionsReadable ? form.state.systemPrompt : '' })
  const disabled = actions.busy
  const panel = useAccountSection(frame)(t('avatar.namedTitle', { name: frame.title }), () => { if (!disabled) close() })
  const id = preview?.avatarAttachmentId ?? agent.avatarAttachmentId
  const items: AdminItem[] = [{ id: 'portrait', kind: 'row', avatar: true, label: frame.title,
    portrait: id ? '/api/attachments/' + encodeURIComponent(id) : undefined }]
  if (preview) {
    if (actions.error) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: actions.error })
    items.push({ id: 'use', kind: 'button', primary: true, disabled, label: t(disabled ? 'avatar.saving' : 'avatar.useThis'),
      run: () => void actions.replace(preview).then(saved => { if (saved) close() }) },
    { id: 'discard', kind: 'button', disabled, label: t('avatar.discard'), run: () => { actions.clearError(); show(undefined) } })
    return <AdminContent {...panel} items={items} />
  }
  const label = t(setting?.setAtScope === 'user' ? 'avatar.ownStyleOption'
    : setting?.setAtScope === 'organization' ? 'avatar.organisationStyleOption' : 'avatar.teamStyleOption',
  { style: portraitStyleName(current, settings) })
  if (locked || disabled || !style.isSuccess) items.push({ id: 'style', kind: 'row', label: t('avatar.style'), detail: label })
  else items.push(pick<AgentAvatarPreset | ''>('style', t('avatar.style'), preset, [{ value: '', label },
    ...AGENT_AVATAR_PRESETS.filter(value => value !== current.preset)
      .map(value => ({ value, label: portraitStyleName(value, settings) }))], choose))
  items.push({ id: 'styles', kind: 'row', label: t('avatar.openTeamStyle'),
    detail: t(locked ? 'avatar.lockedHelp' : 'avatar.oneOffHelp'), run: () => void open(AGENT_PORTRAITS_PATH) },
  textField('prompt', t('avatar.describe'), prompt, describe, { kind: 'area', disabled,
    placeholder: t('avatar.promptPlaceholder'), detail: t('avatar.costNote') }),
  { id: 'generate', kind: 'button', disabled, label: t(actions.isGenerating ? 'avatar.generating' : 'avatar.generate'),
    run: () => void actions.generate(prompt, preset && !locked && style.isSuccess ? { preset } : undefined)
      .then(result => { if (result) show(result) }) })
  return <PictureEditor {...panel} items={items} agentId={agent.id} busy={disabled}
    hasCustom={!!agent.avatarAttachmentId}
    error={actions.error} handleRemove={() => void actions.remove()} handleSave={async blob => {
      await actions.upload(blob)
      close()
    }} />
}
