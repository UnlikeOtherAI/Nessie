import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DEEP_WATER_LANGUAGE_CODES,
  DEEP_WATER_OUTPUT_LANGUAGES,
  type DeepWaterBriefSettingKey,
  type DeepWaterBriefSettings,
} from '@nessie/schemas'
import { REPORT_DETAIL_KEYS, REPORT_DETAIL_OPTIONS, reportDetail, type ReportDetail } from './report-detail'
import { SectionLabel } from '../../primitives/SectionLabel'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Select } from '../../shared/FormControls'
import {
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

/** Eight negotiated settings; report detail chooses chapter depth and composition together. */

export type SettingChange = <K extends DeepWaterBriefSettingKey>(
  key: K,
  value: DeepWaterBriefSettings[K] | null,
) => void

type SettingsEditorProps = {
  editable: boolean
  editedKeys: ReadonlySet<DeepWaterBriefSettingKey>
  locked: ReadonlySet<DeepWaterBriefSettingKey>
  onReportDetailChange: (value: ReportDetail | null) => void
  onChange: SettingChange
  settings: DeepWaterBriefSettings
}

const optionLabel = (options: readonly { label: string; value: string }[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value

/** The server’s choice attribution, plus any unsent local edit. */
const ChoiceActions = ({
  editable,
  edited,
  locked,
  onRelease,
  label,
}: {
  editable: boolean
  edited: boolean
  locked: boolean
  onRelease: () => void
  label: string
}) => {
  const { t } = useTranslation('deepWater')
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--tx3)]">
      {edited ? <span>{t('settings.notSent')}</span> : null}
      {editable && locked ? (
        <button aria-label={t('settings.releaseChoice', { setting: label })}
          className="min-h-11! underline" onClick={onRelease} type="button">{t('settings.letDeepWaterChoose')}</button>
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
}) => {
  const id = useId()
  const { t } = useTranslation('deepWater')
  const keys = settingKey === 'chapterDepth' ? REPORT_DETAIL_KEYS : [settingKey]
  const locked = keys.some((key) => props.locked.has(key))
  const edited = keys.some((key) => props.editedKeys.has(key))
  return (
    <div aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5" data-setting={settingKey} role="group">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-sm font-medium text-[color:var(--tx)]" id={id}>{settingLabel(settingKey)}</span>
        <span className="text-xs text-[color:var(--tx3)]" data-testid={locked ? 'research-setting-locked' : undefined}>
          {t(locked ? 'settings.yourChoice' : 'settings.deepWaterChooses')}
        </span>
      </div>
      {children}
      {edited || (props.editable && locked) ? <ChoiceActions
        editable={props.editable}
        edited={edited}
        label={settingLabel(settingKey)}
        locked={locked}
        onRelease={() => settingKey === 'chapterDepth'
          ? props.onReportDetailChange(null) : props.onChange(settingKey, null)}
      /> : null}
    </div>
  )
}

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
            className="admin-button admin-button-secondary min-h-11!"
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
        className="min-h-11!"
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
      className="min-h-11!"
      value={String(props.settings[key])}
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
  ) : (
    <span className="text-sm text-[color:var(--tx2)]">{optionLabel(options, String(props.settings[key]))}</span>
  )

const ADVANCED_KEYS: readonly DeepWaterBriefSettingKey[] = ['languages', 'searchQuality', 'recency', 'writingStyle']

export const BriefSettingsEditor = (props: SettingsEditorProps) => {
  const { t, i18n } = useTranslation('deepWater')
  const chapterOptions = REPORT_DETAIL_OPTIONS.map((value) => ({ value, label: chapterDepthOptionLabel(value) }))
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
    {props.locked.size > 0 ? <p className="text-xs text-[color:var(--tx3)]">{t('settings.choiceHelp')}</p> : null}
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
    <SettingRow props={props} settingKey="chapterDepth">
      {props.editable ? (
        <Select aria-label={settingLabel('chapterDepth')} className="min-h-11!"
          onChange={(event) => props.onReportDetailChange(event.target.value as ReportDetail)}
          value={reportDetail(props.settings)}>
          {chapterOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      ) : <span className="text-sm text-[color:var(--tx2)]">{chapterDepthOptionLabel(reportDetail(props.settings))}</span>}
      <span className="text-xs text-[color:var(--tx3)]">{t(reportDetail(props.settings) === 'dissertation'
        ? 'settings.dissertationHelp' : 'settings.chapterDepthHelp')}</span>
    </SettingRow>
    <SettingRow props={props} settingKey="outputLanguage">
      {pick(props, 'outputLanguage', outputOptions)}
    </SettingRow>
    <details className="border-t border-[color:var(--sep)]" data-testid="research-brief-advanced">
      <summary className="cursor-pointer py-3 text-sm font-medium text-[color:var(--tx)]">
        {t('settings.advanced')}
        {ADVANCED_KEYS.some((key) => props.editedKeys.has(key)) ? (
          <span className="ml-2 text-xs font-normal text-[color:var(--tx3)]">{t('settings.notSent')}</span>
        ) : null}
      </summary>
      <div className="flex flex-col gap-4 pb-2">
        <SettingRow props={props} settingKey="languages">
          <SourceLanguages props={props} />
          <span className="text-xs text-[color:var(--tx3)]">{t('settings.sourceLanguagesHelp')}</span>
        </SettingRow>
        <SettingRow props={props} settingKey="searchQuality">
          {pick(props, 'searchQuality', searchOptions)}
        </SettingRow>
        <SettingRow props={props} settingKey="recency">{pick(props, 'recency', recencyOptions)}</SettingRow>
        <SettingRow props={props} settingKey="writingStyle">{pick(props, 'writingStyle', writingOptions)}</SettingRow>
      </div>
    </details>
  </section>
  )
}
