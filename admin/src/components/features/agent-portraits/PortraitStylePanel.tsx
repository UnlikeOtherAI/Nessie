import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AGENT_AVATAR_PRESETS,
  AGENT_AVATAR_STYLE_MAX_LENGTH,
  type AgentAvatarPreset,
  type AgentAvatarStyle,
} from '@nessie/schemas'

import type { SettingScope } from '../../../facades/settings/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { Skeleton } from '../../primitives/Skeleton'
import { Switch } from '../../primitives/Switch'
import { AdministratorContact } from '../../shared/AdministratorContact'
import { Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { SaveStatus } from '../../shared/SaveStatus'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { InertGate } from '../settings/ScopedSettingGate'
import { PortraitStyleChoices } from './PortraitStyleChoices'
import { portraitStyleName, type PortraitChoice } from './portrait-styles'

/** The level the picker changes: the working team's, or the organisation's where the session has no team. */
export type PortraitLevel = {
  /** Whether this level holds a lock of its own, carried through every write of its value. */
  lockedHere: boolean
  /** Why a level above stops this one choosing, or null while it may. */
  lockReason: string | null
  /** The level the style in force was set at; null when nobody has chosen. */
  setAt: SettingScope | null
  /** The style in force here. */
  style: AgentAvatarStyle
}

/** Whose style the picker changes: the working team's, named once its name is known, or the organisation's. */
export type PortraitOwner = { kind: 'organisation' } | { kind: 'team'; name: string | null }

/** What the organisation holds above the team: its own style, if it chose one, and its lock. */
export type PortraitOrganisation = { locked: boolean; style: AgentAvatarStyle | null }

export type PortraitStylePanelProps = {
  /** An organisation owner or admin, who chooses; anybody else reads. */
  canManage: boolean
  /** Whom a reader can ask, from `useAdministratorContacts`. */
  contacts: readonly string[]
  failed: boolean
  /** Null while the style is being read. */
  level: PortraitLevel | null
  /** A style, or null to follow the level above again. */
  onLevelChange: (style: AgentAvatarStyle | null) => Promise<unknown>
  onOrganisationChange: (next: PortraitOrganisation) => Promise<unknown>
  onRetry: () => void
  retrying: boolean
  /** Present for an owner or admin working in a team: the organisation's level, beside the team's. */
  organisation: PortraitOrganisation | null
  owner: PortraitOwner
  /** The offer to redraw existing portraits, drawn under the style it follows. */
  redraw?: ReactNode
}

type LevelDraft = { choice: PortraitChoice | 'inherit'; custom: string }
type Patch = { level?: LevelDraft; organisation?: PortraitOrganisation }

/** What a draft sends: a style, null to inherit, or undefined while Custom has no words yet. */
const draftStyle = (draft: LevelDraft): AgentAvatarStyle | null | undefined => {
  if (draft.choice === 'inherit') return null
  if (draft.choice !== 'custom') return { preset: draft.choice }
  const custom = draft.custom.trim()
  return custom ? { custom, preset: 'custom' } : undefined
}

const customWords = (style: AgentAvatarStyle): string => (style.preset === 'custom' ? style.custom : '')

/**
 * Appearance › Agent portraits: the style a team's agents are drawn in.
 *
 * One page for everybody (docs/standards/scoped-settings.md): the working
 * team's style as a strip of real portraits, and under it, for whoever
 * administers the organisation, the style every team starts with and the
 * switch that makes it the only one. Pressing a picture is the choice; Custom
 * is sent once it has words. Anybody else sees the style in force, greyed, and
 * whom to ask.
 */
export const usePortraitChoice = ({
  canManage, level, onLevelChange, onOrganisationChange, organisation, owner,
}: Pick<PortraitStylePanelProps,
  'canManage' | 'level' | 'onLevelChange' | 'onOrganisationChange' | 'organisation' | 'owner'
>) => {
  const { t } = useTranslation('settings')
  const style = level?.style ?? null
  const styleKey = style ? JSON.stringify(style) : 'none'
  const [customOpen, setCustomOpen] = useState(style?.preset === 'custom')
  const [draft, setDraft] = useState(style ? customWords(style) : '')
  // The words this page sent last: the answer to its own write must not pull
  // back a description somebody is still typing.
  const sentCustom = useRef<string | null>(null)
  useEffect(() => {
    if (!style) return
    if (style.preset === 'custom' && style.custom === sentCustom.current) return
    setCustomOpen(style.preset === 'custom')
    setDraft(customWords(style))
    // `style` is read at this render; keying on the object would re-seed on every refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleKey])

  const autosave = useAutosave<Patch>(
    async (patch) => {
      const next = patch.level ? draftStyle(patch.level) : undefined
      if (next !== undefined) {
        sentCustom.current = next?.preset === 'custom' ? next.custom : null
        await onLevelChange(next)
      }
      if (patch.organisation) await onOrganisationChange(patch.organisation)
      return next !== undefined || Boolean(patch.organisation)
    },
    () => {
      // Refused: the picker goes back to what the server holds.
      sentCustom.current = null
      setCustomOpen(style?.preset === 'custom')
      setDraft(style ? customWords(style) : '')
    },
  )

  const choose = (choice: PortraitChoice) => {
    if (choice === 'custom') {
      setCustomOpen(true)
      if (draft.trim()) autosave.save({ level: { choice, custom: draft } })
      return
    }
    setCustomOpen(false)
    if (style?.preset !== choice || level?.setAt !== (owner.kind === 'team' ? 'team' : 'organization')) {
      autosave.save({ level: { choice, custom: '' } })
    }
  }

  const teamName = owner.kind === 'team' ? owner.name : null
  const inherits = owner.kind === 'team' && level?.setAt === 'organization'
  const canFollow = canManage && owner.kind === 'team' && level?.setAt === 'team'
    && level.lockReason === null && organisation?.style != null
  // An owner or admin under their own organisation's lock is told which switch holds it.
  const locked = canManage && level?.lockReason != null
  const lockReason = !locked ? null
    : organisation && teamName ? t('portraits.lockedAbove', { team: teamName }) : level?.lockReason ?? null
  const follow = () => {
    setCustomOpen(false)
    autosave.save({ level: { choice: 'inherit', custom: '' } })
  }
  const describe = (custom: string) => {
    setDraft(custom)
    autosave.saveAfterRest({ level: { choice: 'custom', custom } })
  }
  return { t, style, choose, customOpen, draft, describe, autosave, teamName,
    inherits, locked, lockReason, canFollow, follow }
}

export const PortraitStylePanel = ({
  canManage, contacts, failed, level, onLevelChange, onOrganisationChange, onRetry,
  organisation, owner, redraw, retrying,
}: PortraitStylePanelProps) => {
  const { t, style, choose, customOpen, draft, describe, autosave,
    teamName, inherits, locked, lockReason, canFollow, follow } = usePortraitChoice({
    canManage, level, onLevelChange, onOrganisationChange, organisation, owner,
  })
  const reader = canManage ? null : (
    <AdministratorContact names={contacts} what={t('portraits.readerOnly')} />
  )

  return (
    <div className="settings-content-stack">
      <SettingsGroup description={t('portraits.description')} title={t('portraits.title')}>
        <SettingsRow
          description={owner.kind === 'organisation'
            ? t('portraits.organisationDescription')
            : !teamName ? undefined
              : locked ? t('portraits.teamLocked')
                : t(inherits ? 'portraits.teamInherits' : 'portraits.teamDescription', { team: teamName })}
          layout="stacked"
          title={owner.kind === 'organisation'
            ? t('portraits.organisationOnlyTitle')
            : teamName ? t('portraits.teamTitle', { team: teamName }) : t('portraits.choose')}
        >
          {failed ? (
            <Notice role="alert" tone="danger">
              {t('portraits.loadFailed')}
              <Button className="ms-2" compact loading={retrying} onClick={onRetry}>{t('common.retry')}</Button>
            </Notice>
          ) : !level || !style ? (
            <Skeleton className="w-full" label={t('common.loading')} variant="detail" />
          ) : (
            <div className="grid w-full gap-3">
              <InertGate notice={reader} reason={lockReason}>
                <div className="grid gap-4">
                  <PortraitStyleChoices
                    disabled={!canManage || locked}
                    label={t('portraits.choose')}
                    onChoose={choose}
                    value={customOpen ? 'custom' : style.preset}
                  />
                  {customOpen ? (
                    <FormField
                      className="max-w-xl"
                      help={draft.trim() || style.preset === 'custom'
                        ? t('portraits.customHelp')
                        : t('portraits.customHeld', { style: portraitStyleName(style, t) })}
                      label={t('portraits.customLabel')}
                    >
                      <Textarea
                        autoFocus={style.preset !== 'custom'}
                        disabled={!canManage || locked}
                        maxLength={AGENT_AVATAR_STYLE_MAX_LENGTH}
                        onBlur={autosave.flush}
                        onChange={(event) => describe(event.target.value)}
                        placeholder={t('portraits.customPlaceholder')}
                        rows={2}
                        value={draft}
                      />
                    </FormField>
                  ) : null}
                </div>
              </InertGate>
              {canFollow && organisation?.style ? (
                <button
                  className="w-fit text-left text-sm text-[color:var(--lnk)] hover:underline"
                  onClick={follow}
                  type="button"
                >
                  {t('portraits.followOrganisation', { style: portraitStyleName(organisation.style, t) })}
                </button>
              ) : null}
              <SaveStatus
                error={autosave.state === 'failed' ? t('portraits.saveFailed') : null}
                onRetry={autosave.retry}
                state={autosave.state}
              />
            </div>
          )}
        </SettingsRow>
      </SettingsGroup>

      {canManage && owner.kind === 'team' && !failed && level ? redraw : null}

      {organisation ? (
        <SettingsGroup description={t('portraits.organisation.description')} title={t('portraits.organisation.title')}>
          <SettingsRow title={t('portraits.organisation.style')}>
            <Select
              aria-label={t('portraits.organisation.style')}
              className="min-w-40"
              onChange={(event) => {
                const preset = AGENT_AVATAR_PRESETS.find((entry) => entry === event.target.value)
                if (!preset && event.target.value !== '') return
                autosave.save({ organisation: { locked: organisation.locked, style: preset ? { preset } : null } })
              }}
              size="compact"
              value={organisation.style?.preset ?? ''}
            >
              <option value="">{t('portraits.organisation.none')}</option>
              {AGENT_AVATAR_PRESETS.map((preset: AgentAvatarPreset) => (
                <option key={preset} value={preset}>{portraitStyleName(preset, t)}</option>
              ))}
              {organisation.style?.preset === 'custom' ? (
                <option value="custom">{portraitStyleName('custom', t)}</option>
              ) : null}
            </Select>
          </SettingsRow>
          <SettingsRow
            description={t('portraits.organisation.lockDescription')}
            title={t('portraits.organisation.lock')}
          >
            <Switch
              checked={organisation.locked}
              label={t('portraits.organisation.lock')}
              onChange={(locked) => autosave.save({ organisation: { locked, style: organisation.style } })}
            />
          </SettingsRow>
        </SettingsGroup>
      ) : null}
    </div>
  )
}
