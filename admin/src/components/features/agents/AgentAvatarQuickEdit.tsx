import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_AVATAR_PRESETS, type AgentAvatarPreset } from '@nessie/schemas'
import type { DragEvent } from 'react'
import type { AgentRecord } from '../../../lib/api-client'
import { SETTING_KEYS, settingFor, useScopedSettings } from '../../../facades/settings/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { AGENT_PORTRAITS_PATH, portraitStyleInForce, portraitStyleName } from '../agent-portraits/portrait-styles'
import { ScopedSettingGate } from '../settings/ScopedSettingGate'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AgentAvatar, agentAvatarPx } from '../../shared/AgentAvatar'
import { identityRingRadius } from '../../../lib/identity-shape'
import { CircleImageCropper } from '../../shared/CircleImageCropper'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Dialog } from '../../shared/Dialog'
import {
  type GeneratedAgentAvatar,
  useAgentAvatarChanges,
} from './useAgentAvatarChanges'
import { AgentAvatarGenerationIndicator } from './AgentAvatarGenerationIndicator'
import { agentDisplayName } from '../../../facades/agents/agent-display-name'

export type AgentAvatarContext = {
  name: string
  role: string
  systemPrompt: string
}

type AgentAvatarQuickEditProps = {
  agent: AgentRecord
  // Draft name/role/prompt from an open editor, so a generated headshot reflects
  // edits not yet saved. Defaults to the agent's stored values.
  avatarContext?: AgentAvatarContext
  canEdit: boolean
  // Trigger avatar size; the modal always shows a larger preview.
  size?: 'lg' | 'xl'
}

const PencilIcon = () => (
  <svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" width="14">
    <path d="M12 20h9" strokeLinecap="round" />
    <path d="M16.5 3.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L16.5 3.5z" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const SparkleIcon = () => (
  <svg aria-hidden="true" fill="none" height="16" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
    <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15z" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const UploadIcon = () => (
  <svg aria-hidden="true" fill="none" height="16" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
    <path d="M12 16V4m0 0L8 8m4-4l4 4M5 14v5h14v-5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const isImageFile = (file: File): boolean => file.type.startsWith('image/')

export const AgentAvatarQuickEdit = ({
  agent,
  avatarContext,
  canEdit,
  size = 'lg',
}: AgentAvatarQuickEditProps) => {
  const { t } = useTranslation('agents')
  const { t: settingsT } = useTranslation('settings')
  const displayName = agentDisplayName(agent, t)
  const { me, token } = useAuthSession()
  const openRoute = useOpenRoute()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [open, setOpen] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [generated, setGenerated] = useState<GeneratedAgentAvatar | null>(null)
  const [prompt, setPrompt] = useState('')
  // Another house style for this one portrait; null draws in the style in force.
  const [oneOff, setOneOff] = useState<AgentAvatarPreset | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false)
  const avatarChanges = useAgentAvatarChanges(
    agent.id,
    avatarContext ?? {
      name: agent.name,
      role: agent.role,
      systemPrompt: agent.systemPrompt ?? '',
    },
  )
  // The style is the team's (Appearance › Agent portraits), resolved for this
  // person with their team passed down so the middle of the cascade reaches
  // them. The dialog shows which style a drawing will come out in, lets this
  // one portrait take another house style, and points at the page that owns
  // the choice. A level above that locked the style greys the control: the
  // server ignores a one-off style then, and offering it would be a lie.
  const styleSettings = useScopedSettings('user', [SETTING_KEYS.agentAvatarStyle], me?.context.teamId ?? null)
  const styleSetting = settingFor(styleSettings.data, SETTING_KEYS.agentAvatarStyle)
  const styleInForce = portraitStyleInForce(styleSetting)
  const styleLocked = styleSetting?.canEdit === false

  const hasCustom = Boolean(agent.avatarAttachmentId)
  const close = () => {
    setOpen(false)
    setGenerated(null)
    setPrompt('')
    setOneOff(null)
    setFileError(null)
    setRemoveConfirmOpen(false)
  }

  const selectFile = (file?: File) => {
    setFileError(null)
    avatarChanges.clearError()
    if (!file) return
    if (!isImageFile(file)) {
      setFileError(t('avatar.chooseImage'))
      return
    }
    setSelectedFile(file)
  }

  const handleGenerate = async () => {
    setFileError(null)
    const preview = await avatarChanges.generate(
      prompt,
      oneOff && !styleLocked ? { preset: oneOff } : undefined,
    )
    if (preview) setGenerated(preview)
  }

  const openPortraitSettings = () => {
    close()
    openRoute(AGENT_PORTRAITS_PATH)
  }

  const handleUseGenerated = async () => {
    if (!generated) return
    if (await avatarChanges.replace(generated)) close()
  }

  const handleRemove = async () => {
    await avatarChanges.remove()
    close()
  }

  const handleSaveUpload = async (blob: Blob) => {
    await avatarChanges.upload(blob)
    setSelectedFile(null)
    close()
  }

  const previewAgent = { ...agent, ...generated, name: displayName }
  const error = fileError ?? avatarChanges.error

  return (
    <>
      <div className="relative inline-flex">
        <AgentAvatar agent={{ ...agent, name: displayName }} size={size} token={token} />
        {canEdit ? (
          <button
            aria-label={t('avatar.editNamed', { name: displayName })}
            className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full border-2 border-[color:var(--sb)] bg-[color:var(--accent)] text-[color:var(--on-accent)] shadow-sm transition hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)] focus:ring-offset-2 focus:ring-offset-[color:var(--main)]"
            onClick={() => {
              setFileError(null)
              avatarChanges.clearError()
              setOpen(true)
            }}
            title={t('avatar.change')}
            type="button"
          >
            <PencilIcon />
          </button>
        ) : null}
      </div>

      <Dialog onClose={close} open={open} title={t('avatar.namedTitle', { name: displayName })}>
        <div className="flex flex-col items-center gap-4 pt-2">
          <div
            className="ring-1 ring-[color:var(--sep)]"
            style={{ borderRadius: identityRingRadius(agentAvatarPx('xl'), 1) }}
          >
            <AgentAvatar agent={previewAgent} size="xl" token={token} />
          </div>

          {avatarChanges.isGenerating ? <AgentAvatarGenerationIndicator /> : null}

          {generated ? (
            <div className="flex w-full gap-2">
              <button
                className="admin-button admin-button-secondary flex-1"
                disabled={avatarChanges.busy}
                onClick={() => setGenerated(null)}
                type="button"
              >
                {t('avatar.discard')}
              </button>
              <button
                className="admin-button admin-button-primary flex-1"
                disabled={avatarChanges.isReplacing}
                onClick={() => void handleUseGenerated()}
                type="button"
              >
                {avatarChanges.isReplacing ? t('avatar.saving') : t('avatar.useThis')}
              </button>
            </div>
          ) : (
            <div className="w-full space-y-3">
              <div className="grid gap-1.5">
                <ScopedSettingGate setting={styleSetting}>
                  <FormField label={t('avatar.style')}>
                    <Select
                      onChange={(event) => setOneOff(
                        AGENT_AVATAR_PRESETS.find((preset) => preset === event.target.value) ?? null,
                      )}
                      value={oneOff ?? ''}
                    >
                      <option value="">
                        {t(styleSetting?.setAtScope === 'user' ? 'avatar.ownStyleOption'
                          : styleSetting?.setAtScope === 'organization' ? 'avatar.organisationStyleOption'
                            : 'avatar.teamStyleOption', {
                          style: portraitStyleName(styleInForce, settingsT),
                        })}
                      </option>
                      {AGENT_AVATAR_PRESETS.filter((preset) => preset !== styleInForce.preset).map((preset) => (
                        <option key={preset} value={preset}>{portraitStyleName(preset, settingsT)}</option>
                      ))}
                    </Select>
                  </FormField>
                </ScopedSettingGate>
                <p className="text-xs text-[color:var(--tx3)]">
                  {t(styleLocked ? 'avatar.lockedHelp' : 'avatar.oneOffHelp')}{' '}
                  <button
                    className="text-[color:var(--lnk)] hover:underline"
                    onClick={openPortraitSettings}
                    type="button"
                  >
                    {t('avatar.openTeamStyle')}
                  </button>
                </p>
              </div>
              <input
                aria-label={t('avatar.describe')}
                className="admin-input w-full"
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !avatarChanges.busy) {
                    event.preventDefault()
                    void handleGenerate()
                  }
                }}
                placeholder={t('avatar.promptPlaceholder')}
                type="text"
                value={prompt}
              />
              <div className="flex gap-2">
                <button
                  className="admin-button admin-button-primary flex-1 gap-1.5"
                  disabled={avatarChanges.busy}
                  onClick={() => void handleGenerate()}
                  type="button"
                >
                  <SparkleIcon />
                  {avatarChanges.isGenerating ? t('avatar.generating') : t('avatar.generate')}
                </button>
                <button
                  aria-label={t('avatar.uploadImage')}
                  className="admin-button admin-button-secondary gap-1.5"
                  disabled={avatarChanges.busy}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event: DragEvent<HTMLButtonElement>) => {
                    event.preventDefault()
                    selectFile(event.dataTransfer.files[0])
                  }}
                  type="button"
                >
                  <UploadIcon />
                  {t('avatar.upload')}
                </button>
              </div>
              <p className="text-xs text-[color:var(--tx3)]">{t('avatar.costNote')}</p>
            </div>
          )}

          {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
        </div>

        {hasCustom && !generated ? (
          <div className="mt-5 flex justify-end border-t border-[color:var(--sep)] pt-3">
            <button
              className="text-sm font-medium text-[color:var(--danger-text)] transition hover:underline disabled:opacity-60"
              disabled={avatarChanges.busy}
              onClick={() => setRemoveConfirmOpen(true)}
              type="button"
            >
              {t('avatar.removeImage')}
            </button>
          </div>
        ) : null}

        <input
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            selectFile(event.target.files?.[0])
            event.target.value = ''
          }}
          ref={fileInputRef}
          type="file"
        />

        <ConfirmDialog
          blocking
          body={t('avatar.removeWarning')}
          confirmLabel={t('avatar.removeImage')}
          destructive
          onCancel={() => setRemoveConfirmOpen(false)}
          onConfirm={() => void handleRemove()}
          open={removeConfirmOpen}
          pending={avatarChanges.busy}
          title={t('avatar.removeTitle')}
        />
      </Dialog>

      {selectedFile ? (
        <CircleImageCropper
          busy={avatarChanges.busy}
          description={t('avatar.cropDescription')}
          file={selectedFile}
          onCancel={() => setSelectedFile(null)}
          onSave={handleSaveUpload}
          saveLabel={t('avatar.save')}
          shape="rounded"
          title={t('avatar.editTitle')}
        />
      ) : null}
    </>
  )
}
