import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { MODEL_TIER_LEVELS, type ModelTierChoice } from '../../../facades/inference-models/model-tiers'
import type { AgentModelOption } from '../../../lib/api-client'
import { Input } from '../../shared/FormControls'
import { ModelCombobox } from '../agents/designer/ModelCombobox'
import { CostMeter } from './CostMeter'
import { samePair, type LevelDraft, type ModelPair } from './model-tiers-draft'
import { tierDescription } from './tier-copy'

type ModelTierLadderProps = {
  /** The models this scope may offer; null when the catalogue could not be read. */
  choices: readonly ModelTierChoice[] | null
  /** Distinguishes this ladder's field ids from another on the page. */
  idPrefix: string
  levels: readonly LevelDraft[]
  /** Absent renders the ladder read-only: a team that uses its organisation's. */
  onChange?: (index: number, next: LevelDraft) => void
  /** A level's name was left: what was typed is saved now rather than after its rest. */
  onNameBlur?: () => void
  /**
   * One more line under a level, lined up with its name — the installation's
   * estimate of what credits buy on it. Null leaves the row as it is.
   */
  renderExtra?: (row: { index: number; level: number; name: string }) => ReactNode
}

const asOption = (choice: ModelTierChoice): AgentModelOption => ({ ...choice, source: 'ledger' })

/**
 * A saved pair the catalogue no longer offers here — switched off on this
 * page, or withdrawn upstream — still shows as the level's model, so the
 * administrator sees what people have stopped being offered and can move it.
 */
const standIn = (pair: ModelPair): AgentModelOption => ({
  displayName: pair.model,
  model: pair.model,
  provider: pair.provider,
  providerDisplayName: pair.provider,
  source: 'ledger',
})

// One line per level on a desktop — name, model, remove — and a stack on a
// phone, where the remove control rides on the name's line instead of taking
// a row of its own.
const rowGrid = [
  'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-3',
  'md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_6rem] md:items-start',
].join(' ')

// The description lines up under the name: the meter's 23px and the 12px gap.
const METER_INDENT = 'pl-[35px]'

/**
 * The five levels, cheapest first. Each row is the whole decision for one
 * level — what people see it called, and which model it runs on — with the
 * level's cost and meaning on the left so the administrator puts a model
 * where its price belongs.
 */
export const ModelTierLadder = ({
  choices, idPrefix, levels, onChange, onNameBlur, renderExtra,
}: ModelTierLadderProps) => {
  const { t } = useTranslation('modelTiers')
  const options = (choices ?? []).map(asOption)
  const readOnly = !onChange
  const rows = levels.map((draft, index) => ({ draft, index, level: MODEL_TIER_LEVELS[index] ?? index + 1 }))
  const shown = readOnly ? rows.filter((row) => row.draft.pair !== null) : rows

  if (readOnly && shown.length === 0) {
    return <p className="text-sm text-[color:var(--tx3)]">{t('settings.noChoicesSet')}</p>
  }

  return (
    <ol
      aria-label={t('settings.ladderLabel')}
      className="divide-y divide-[color:var(--sep)] overflow-hidden rounded-xl border border-[color:var(--sep)]"
    >
      {shown.map(({ draft, index, level }) => {
        const defaultName = t(`levels.${level}.name`)
        const name = draft.label.trim() || defaultName
        const offered = draft.pair
          ? options.find((option) => samePair(option, draft.pair)) ?? null
          : null
        const unavailable = draft.pair !== null && choices !== null && offered === null
        const value = draft.pair ? offered ?? standIn(draft.pair) : null
        // A model is one level's: offering it twice would give one choice two
        // names and prices. The level's own model always stays on its list.
        const available = options.filter((option) =>
          !levels.some((other, otherIndex) => otherIndex !== index && samePair(option, other.pair)))
        const extra = renderExtra?.({ index, level, name }) ?? null
        const remove = draft.pair ? (
          <button
            aria-label={t('settings.removeLevel', { name })}
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => onChange?.(index, { ...draft, pair: null })}
            type="button"
          >
            {t('settings.remove')}
          </button>
        ) : (
          <span className="text-xs leading-8 text-[color:var(--tx3)]">{t('settings.notOffered')}</span>
        )
        return (
          <li className={rowGrid} data-testid={`${idPrefix}-level-${level}`} key={level}>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-3">
                <CostMeter level={level} />
                {readOnly ? (
                  <span className="truncate text-sm font-medium text-[color:var(--tx)]">{name}</span>
                ) : (
                  <Input
                    aria-label={t('settings.nameFor', { level })}
                    className="min-w-0 flex-1 font-medium"
                    maxLength={40}
                    onBlur={onNameBlur}
                    onChange={(event) => onChange(index, { ...draft, label: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') onNameBlur?.()
                    }}
                    placeholder={defaultName}
                    size="compact"
                    value={draft.label}
                  />
                )}
              </div>
              <p className={`mt-1 text-xs leading-5 text-[color:var(--tx3)] ${METER_INDENT}`}>
                {tierDescription(level, t)}
              </p>
            </div>

            {readOnly ? (
              <div className="col-span-2 min-w-0 md:col-span-2 md:pt-0.5">
                <div className="truncate text-sm text-[color:var(--tx2)]">{value?.displayName}</div>
                <div className="truncate text-[10px] leading-4 text-[color:var(--tx3)]">
                  {value ? `${value.model} · ${value.providerDisplayName}` : null}
                </div>
              </div>
            ) : (
              <>
                <div className="justify-self-end md:order-3">{remove}</div>
                <div className="col-span-2 min-w-0 md:order-2 md:col-span-1">
                  <ModelCombobox
                    disabled={choices === null}
                    emptyLabel={t('settings.noModelMatches')}
                    id={`${idPrefix}-model-${level}`}
                    onSelect={(option) => onChange(index, {
                      ...draft,
                      pair: { model: option.model, provider: option.provider },
                    })}
                    options={unavailable && value ? [value, ...available] : available}
                    placeholder={t('settings.chooseModel')}
                    value={value}
                  />
                </div>
              </>
            )}

            {unavailable ? (
              <p
                className={`col-span-2 text-xs text-[color:var(--warning-text)] md:order-4 md:col-span-3 ${METER_INDENT}`}
                role="status"
              >
                {t(readOnly ? 'settings.modelUnavailableReadOnly' : 'settings.modelUnavailableNamed', { model: value?.displayName ?? '', name })}
              </p>
            ) : null}
            {extra ? (
              <div className={`col-span-2 md:order-5 md:col-span-3 ${METER_INDENT}`}>{extra}</div>
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}
