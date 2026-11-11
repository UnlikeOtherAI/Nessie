import {
  AGENT_SPEAKING_STYLE_MAX_CHARS,
  AGENT_SPEAKING_STYLE_PRESETS,
  GEMINI_LIVE_VOICES,
  GROK_CALL_MODEL,
  GROK_CALL_VOICES,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useVoiceModels } from '../../../../facades/agents/telephone-voice'
import { CUSTOM_STYLE_VALUE, presetForText, presetTextById } from './speaking-style'
import { FormField } from '../../../shared/FormField'
import { Select, Textarea } from '../../../shared/FormControls'

/**
 * How this agent sounds on a call, and how it talks everywhere.
 *
 * The two used to share one fieldset. They answer different questions on the
 * agent page, so they now live on different tabs: the voice beside the other
 * run settings (Settings), the manner beside the instructions it is published
 * with as `personality.md` (Instructions).
 *
 * Each renders inside its own `<fieldset>`, and read-only is that element's
 * `disabled` rather than a per-control prop: the native attribute disables
 * every descendant, including one added here later — the drift a per-control
 * prop invites, and exactly how this section once stayed live on a built-in
 * agent's page after the read-only mode shipped.
 *
 * Gemini voices are `GEMINI_LIVE_VOICES`: Google publishes no API that
 * enumerates them, so the list is curated once in `@nessie/schemas`. Grok
 * voices (`GROK_CALL_VOICES`) are curated there too, and offered only when
 * Ledger's discovery lists the model for this team; a Grok voice makes the
 * agent's browser calls run through Nessie.
 */

const DEFAULT_VOICE_VALUE = ''

const legendClass = 'text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]'

type AgentVoiceFieldProps = {
  disabled?: boolean
  onVoiceNameChange: (voiceName: string) => void
  voiceName: string
}

export const AgentVoiceField = ({ disabled = false, onVoiceNameChange, voiceName }: AgentVoiceFieldProps) => {
  const { t } = useTranslation('agents')
  const models = useVoiceModels()
  // Grok voices are offered only when Ledger lets this team pay for the model
  // with device audio; a saved Grok voice stays visible, marked, when it is not.
  const grok = models.data?.models.find((model) => model.provider === 'xai'
    && model.model === GROK_CALL_MODEL && model.formats?.includes('audio/pcm'))
  const grokVoices = GROK_CALL_VOICES.filter((voice) =>
    grok?.voices.some((offered) => offered.voice === voice.providerVoice) || voice.name === voiceName)
  return (
  <fieldset className="grid gap-1.5 border-0 p-0" data-testid="agent-voice" disabled={disabled}>
    <FormField
      help={t('designer.speech.voiceHelp')}
      label={t('designer.speech.voice')}
    >
      <Select onChange={(event) => onVoiceNameChange(event.target.value)} value={voiceName}>
        <option value={DEFAULT_VOICE_VALUE}>{t('designer.speech.deploymentDefault')}</option>
        <optgroup label={t('designer.speech.geminiVoices')}>
          {GEMINI_LIVE_VOICES.map((voice) => (
            <option key={voice.name} value={voice.name}>
              {`${voice.name} — ${voice.description}`}
            </option>
          ))}
        </optgroup>
        {grokVoices.length > 0 && (
          <optgroup label={t('designer.speech.grokVoices')}>
            {grokVoices.map((voice) => (
              <option key={voice.name} value={voice.name}>
                {grok?.voices.some((offered) => offered.voice === voice.providerVoice)
                  ? `${voice.name} — ${voice.description}`
                  : t('designer.speech.voiceUnavailable', { name: voice.name })}
              </option>
            ))}
          </optgroup>
        )}
      </Select>
    </FormField>
  </fieldset>
  )
}

type AgentMannerFieldProps = {
  disabled?: boolean
  /** The wording is finished — a preset picked, or the field left — so a waiting save goes now. */
  onCommit?: () => void
  onSpeakingStyleChange: (style: string) => void
  speakingStyle: string
}

/**
 * The style dropdown is a *starting point*, never the stored value: picking a
 * preset writes its wording into the field below, and after that the field is
 * the person's. The select's value is derived from the text rather than held
 * in state, so a re-render can never silently replace an edit.
 */
export const AgentMannerField = ({
  disabled = false,
  onCommit,
  onSpeakingStyleChange,
  speakingStyle,
}: AgentMannerFieldProps) => {
  const { t } = useTranslation('agents')
  const selectedPreset = presetForText(speakingStyle)
  return (
    <fieldset className="grid gap-3 border-0 p-0" data-testid="agent-manner" disabled={disabled}>
      {/* A `<legend>` cannot be a `<label htmlFor>`, so it carries FieldLabel's
          classes directly — the native field styling used by this control. */}
      <legend className={legendClass}>{t('designer.speech.title')}</legend>
      <p className="text-xs text-[color:var(--tx3)]">
        {t('designer.speech.description')}
      </p>
      <FormField
        help={t('designer.speech.styleHelp')}
        label={t('designer.speech.styleLabel')}
      >
        <Select
          onChange={(event) => {
            // "Custom" describes text that already exists — selecting it must
            // not wipe the wording it is describing, so it seeds nothing.
            const text = presetTextById(event.target.value)
            if (text === null) return
            onSpeakingStyleChange(text)
            onCommit?.()
          }}
          value={selectedPreset}
        >
          <option value={CUSTOM_STYLE_VALUE}>
            {speakingStyle.trim() ? t('designer.speech.custom') : t('designer.speech.none')}
          </option>
          {AGENT_SPEAKING_STYLE_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </Select>
      </FormField>
      <Textarea
        aria-label={t('designer.speech.ariaLabel')}
        autoComplete="off"
        className="resize-none"
        maxLength={AGENT_SPEAKING_STYLE_MAX_CHARS}
        onBlur={onCommit}
        onChange={(event) => onSpeakingStyleChange(event.target.value)}
        placeholder={t('designer.speech.placeholder')}
        rows={4}
        size="compact"
        value={speakingStyle}
      />
    </fieldset>
  )
}
