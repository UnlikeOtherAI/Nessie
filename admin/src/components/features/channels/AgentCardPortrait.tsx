import {
  AGENT_PORTRAIT_GENDERS, AGENT_PORTRAIT_HAIR_COLOURS, AGENT_PORTRAIT_SKIN_COLOURS,
  type AgentPortraitCardStyle, type PresentedAgentCardBlock,
} from '@nessie/schemas'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Input, Select, Textarea } from '../../shared/FormControls'
import type { AgentCardFieldValue } from './AgentCardBlocks'

const samples: Record<AgentPortraitCardStyle, string[]> = {
  photo: ['photo'], illustrated: ['illustrated'], character: ['nessie', 'robot'], abstract: ['abstract'], house: [],
}

const selectors = [
  { name: 'gender', options: AGENT_PORTRAIT_GENDERS },
  { name: 'hairColour', options: AGENT_PORTRAIT_HAIR_COLOURS },
  { name: 'skinColour', options: AGENT_PORTRAIT_SKIN_COLOURS },
] as const

export const portraitCardActiveValues = (values: Record<string, AgentCardFieldValue>) => {
  const { portraitStyle } = values
  const keys = portraitStyle === 'photo' || portraitStyle === 'illustrated'
    ? ['portraitStyle', 'gender', 'hairColour', 'skinColour', 'details']
    : portraitStyle === 'character' ? ['portraitStyle', 'character'] : ['portraitStyle']
  return Object.fromEntries(keys.flatMap((key) => typeof values[key] === 'string' && values[key].trim()
    ? [[key, values[key]]] : []))
}

export const AgentCardPortrait = ({ block, disabled, onChange, settled, values }: {
  block: Extract<PresentedAgentCardBlock, { type: 'portrait' }>
  disabled: boolean
  onChange: (key: string, value: AgentCardFieldValue) => void
  settled: boolean
  values: Record<string, AgentCardFieldValue>
}) => {
  const { t } = useTranslation('channels')
  const id = useId()
  const style = String(values.portraitStyle ?? '')
  if (settled) return null

  return (
    <div className="grid gap-3">
      {block.locked ? <p className="text-xs text-[color:var(--tx2)]">{t('child.agentCard.portrait.locked')}</p> : null}
      <fieldset className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4" disabled={disabled}>
        <legend className="sr-only">{t('child.agentCard.portrait.style')}</legend>
        {block.styles.map((option) => (
          <label
            className="relative grid cursor-pointer content-start gap-1.5 rounded-lg border border-[color:var(--sep)] p-1.5 text-xs font-semibold has-[:checked]:border-[color:var(--accent)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[color:var(--accent)]"
            key={option}
          >
            <input
              className="sr-only"
              data-agent-card-field="portraitStyle"
              checked={style === option}
              name={id}
              onChange={() => onChange('portraitStyle', option)}
              type="radio"
              value={option}
            />
            {samples[option].length ? (
              <span className="relative flex aspect-square w-full overflow-hidden rounded-md">
                {samples[option].map((sample) => (
                  <img alt="" className="min-w-0 flex-1 object-cover" key={sample} src={`/portrait-styles/${sample}.webp`} />
                ))}
                {style === option ? (
                  <span aria-hidden="true" className="absolute right-1 top-1 rounded-full bg-[color:var(--accent)] px-1.5 text-[color:var(--on-accent)]">✓</span>
                ) : null}
              </span>
            ) : null}
            <span>{t(`child.agentCard.portrait.styles.${option}`)}</span>
          </label>
        ))}
      </fieldset>
      {style === 'photo' || style === 'illustrated' ? (
        <div className="grid gap-3 border-t border-[color:var(--sep)] pt-3">
          <div className="grid gap-2 sm:grid-cols-3">
            {selectors.map(({ name, options }) => (
              <label className="grid gap-1 text-xs font-medium" key={name}>
                {t(`child.agentCard.portrait.${name}`)}
                <Select className="min-h-11" disabled={disabled} onChange={(event) => onChange(name, event.target.value)}
                  value={String(values[name] ?? '')}>
                  <option value="">{t('child.agentCard.portrait.noPreference')}</option>
                  {options.map((option) => <option key={option} value={option}>{t(`child.agentCard.portrait.options.${option}`)}</option>)}
                </Select>
              </label>
            ))}
          </div>
          <label className="grid gap-1 text-xs font-medium">
            {t('child.agentCard.portrait.details')}
            <Textarea disabled={disabled} maxLength={300} onChange={(event) => onChange('details', event.target.value)}
              placeholder={t('child.agentCard.portrait.detailsExample')} rows={2} value={String(values.details ?? '')} />
          </label>
        </div>
      ) : null}
      {style === 'character' ? (
        <label className="grid gap-1 border-t border-[color:var(--sep)] pt-3 text-xs font-medium">
          {t('child.agentCard.portrait.styles.character')}
          <Input className="min-h-11" disabled={disabled} maxLength={120} onChange={(event) => onChange('character', event.target.value)}
            placeholder={t('child.agentCard.portrait.characterExample')} value={String(values.character ?? '')} />
        </label>
      ) : null}
    </div>
  )
}
