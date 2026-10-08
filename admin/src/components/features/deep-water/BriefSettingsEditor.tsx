import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { faLock } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  DEEP_WATER_LANGUAGE_CODES,
  DEEP_WATER_OUTPUT_LANGUAGES,
  type DeepWaterBriefSettingKey,
  type DeepWaterBriefSettings,
} from '@nessie/schemas'
import { SectionLabel } from '../../primitives/SectionLabel'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Select } from '../../shared/FormControls'
import {
  CHAPTER_DEPTH_OPTIONS,
  DEPTH_OPTIONS,
  RECENCY_OPTIONS,
  SEARCH_QUALITY_OPTIONS,
  WRITING_STYLE_OPTIONS,
  chapterDepthOptionLabel,
  depthLabel,
  depthOptionDescription,
  depthOptionLabel,
  languageName,
  recencyOptionLabel,
  searchQualityOptionLabel,
  settingLabel,
  sourceLanguagesLabel,
  writingStyleOptionLabel,
} from './research-presentation'

/**
 * The seven settings a brief negotiates (contract §3), with their UK English
 * labels. A setting the person chose is locked against the planner and shows
 * a lock; "Let DeepWater choose" hands it back. Output length is negotiated
 * through chapter detail; the launch choice separately selects summary or full report, and
 * visibility is not a setting here (the person-only publish switch is).
 */

export type SettingChange = <K extends DeepWaterBriefSettingKey>(
  key: K,
  value: DeepWaterBriefSettings[K] | null,
) => void

type SettingsEditorProps = {
  editable: boolean
  editedKeys: ReadonlySet<DeepWaterBriefSettingKey>
  locked: ReadonlySet<DeepWaterBriefSettingKey>
  onChange: SettingChange
  settings: DeepWaterBriefSettings
}

const optionLabel = (options: readonly { label: string; value: string }[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value

/** What the planner may and may not change, and whether the person's change is still unsent. */
const LockState = ({
  editable,
  edited,
  locked,
  onRelease,
}: {
  editable: boolean
  edited: boolean
  locked: boolean
  onRelease: () => void
}) => {
  const { t } = useTranslation('deepWater')
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--tx3)]">
      {locked ? (
        <span className="flex items-center gap-1 text-[color:var(--tx2)]" data-testid="research-setting-locked">
          <FontAwesomeIcon aria-hidden="true" className="h-2.5 w-2.5" icon={faLock} />
          {t('settings.yourChoice')}
        </span>
      ) : (
        <span>{t('settings.deepWaterChooses')}</span>
      )}
      {edited ? <span>· {t('settings.notSent')}</span> : null}
      {editable && locked ? (
        <button className="underline" onClick={onRelease} type="button">{t('settings.letDeepWaterChoose')}</button>
      ) : null}
    </span>
  )
}

const SettingRow = ({
  children,
  settingKey,
  props,
}: {
  children: ReactNode
  props: SettingsEditorProps
  settingKey: DeepWaterBriefSettingKey
}) => (
  <div className="flex flex-col gap-1.5" data-setting={settingKey}>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="text-sm font-medium text-[color:var(--tx)]">{settingLabel(settingKey)}</span>
      <LockState
        editable={props.editable}
        edited={props.editedKeys.has(settingKey)}
        locked={props.locked.has(settingKey)}
        onRelease={() => props.onChange(settingKey, null)}
      />
    </div>
    {children}
  </div>
)

const SourceLanguages = ({ props }: { props: SettingsEditorProps }) => {
  const { t, i18n } = useTranslation('deepWater')
  const chosen = props.settings.languages
  if (!props.editable) {
    return <span className="text-sm text-[color:var(--tx2)]">{sourceLanguagesLabel(chosen, i18n.language)}</span>
  }
  const set = (next: DeepWaterBriefSettings['languages']) => props.onChange('languages', next)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-1.5">
        {chosen.length === 0 ? <span className="text-sm text-[color:var(--tx2)]">{t('settings.anyLanguage')}</span> : null}
        {chosen.map((code) => (
          <button
            aria-label={t('settings.removeLanguage', { language: languageName(code, i18n.language) })}
            className="admin-button admin-button-secondary admin-button-compact"
            key={code}
            onClick={() => set(chosen.filter((entry) => entry !== code))}
            type="button"
          >
            {languageName(code, i18n.language)} ×
          </button>
        ))}
      </div>
      <Select
        aria-label={t('settings.addSourceLanguage')}
        onChange={(event) => {
          const code = event.target.value as DeepWaterBriefSettings['languages'][number]
          if (code && !chosen.includes(code)) set([...chosen, code])
        }}
        size="compact"
        value=""
      >
        <option value="">{t('settings.addLanguage')}</option>
        {DEEP_WATER_LANGUAGE_CODES.filter((code) => !chosen.includes(code))
          .map((code) => ({ code, name: languageName(code, i18n.language) }))
          .sort((left, right) => left.name.localeCompare(right.name, i18n.language))
          .map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
      </Select>
    </div>
  )
}

const pick = <K extends DeepWaterBriefSettingKey>(
  props: SettingsEditorProps,
  key: K,
  options: readonly { label: string; value: string }[],
) =>
  props.editable ? (
    <Select
      aria-label={settingLabel(key)}
      onChange={(event) => props.onChange(key, event.target.value as DeepWaterBriefSettings[K])}
      size="compact"
      value={String(props.settings[key])}
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
  ) : (
    <span className="text-sm text-[color:var(--tx2)]">{optionLabel(options, String(props.settings[key]))}</span>
  )

export const BriefSettingsEditor = (props: SettingsEditorProps) => {
  const { t, i18n } = useTranslation('deepWater')
  const chapterOptions = CHAPTER_DEPTH_OPTIONS.map((value) => ({ value, label: chapterDepthOptionLabel(value) }))
  const searchOptions = SEARCH_QUALITY_OPTIONS.map((value) => ({ value, label: searchQualityOptionLabel(value) }))
  const recencyOptions = RECENCY_OPTIONS.map((value) => ({ value, label: recencyOptionLabel(value) }))
  const writingOptions = WRITING_STYLE_OPTIONS.map((value) => ({ value, label: writingStyleOptionLabel(value) }))
  const outputOptions = DEEP_WATER_OUTPUT_LANGUAGES.map((code) => ({
    label: languageName(code, i18n.language),
    value: code,
  }))
  return (
  <section aria-label={t('settings.title')} className="flex flex-col gap-4" data-testid="research-brief-settings">
    <h3><SectionLabel as="span" size="sm">{t('settings.title')}</SectionLabel></h3>
    <SettingRow props={props} settingKey="depth">
      {props.editable ? (
        <ChoiceGroup
          label={settingLabel('depth')}
          labelHidden
          onChange={(value) => props.onChange('depth', value)}
          options={DEPTH_OPTIONS.map((value) => ({ label: depthOptionLabel(value), value }))}
          value={props.settings.depth}
        />
      ) : (
        <span className="text-sm text-[color:var(--tx2)]">{depthLabel(props.settings.depth)}</span>
      )}
      <span className="text-xs text-[color:var(--tx3)]">
        {depthOptionDescription(props.settings.depth)}
      </span>
    </SettingRow>
    <SettingRow props={props} settingKey="chapterDepth">{pick(props, 'chapterDepth', chapterOptions)}</SettingRow>
    <SettingRow props={props} settingKey="searchQuality">
      {pick(props, 'searchQuality', searchOptions)}
    </SettingRow>
    <SettingRow props={props} settingKey="languages"><SourceLanguages props={props} /></SettingRow>
    <SettingRow props={props} settingKey="outputLanguage">
      {pick(props, 'outputLanguage', outputOptions)}
    </SettingRow>
    <SettingRow props={props} settingKey="recency">{pick(props, 'recency', recencyOptions)}</SettingRow>
    <SettingRow props={props} settingKey="writingStyle">{pick(props, 'writingStyle', writingOptions)}</SettingRow>
  </section>
  )
}
