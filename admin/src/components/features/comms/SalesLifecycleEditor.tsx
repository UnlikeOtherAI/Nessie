import { SALES_MARKS, SalesStageListSchema, type SalesStage } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LifecycleStageMark } from './LifecycleStageMark'
import { LifecycleStageRow } from './LifecycleStageRow'
import { salesStageText } from './sales-stage-text'
import type { useSalesLifecycleSettings } from '../../../facades/comms/outbox'

type Rules = { stages: SalesStage[]; version: number; canManage: boolean }
type Draft = { base: Rules; stages: SalesStage[]; replacements: Record<string, string> }

const begin = (base: Rules): Draft => ({ base, stages: base.stages, replacements: {} })

/** Reapply only the author's name and rule edits. The latest order, marks and archive decisions survive. */
function reapplyStageText(draft: Draft, latest: Rules): Draft {
  const stages = latest.stages.map(stage => {
    const before = draft.base.stages.find(s => s.key === stage.key)
    const mine = draft.stages.find(s => s.key === stage.key)
    if (!before || !mine) return stage
    return { ...stage, label: before.label === mine.label ? stage.label : mine.label,
      instruction: before.instruction === mine.instruction ? stage.instruction : mine.instruction }
  })
  const added = draft.stages.filter(s => !draft.base.stages.some(b => b.key === s.key) && !stages.some(b => b.key === s.key))
  return { ...begin(latest), stages: [...stages, ...added] }
}

const button = 'admin-button admin-button-secondary'
export const SalesLifecycleEditor = ({ latest, settings }: { latest: Rules; settings: ReturnType<typeof useSalesLifecycleSettings> }) => {
  const { t } = useTranslation('commsOutbox')
  const [local, setLocal] = useState<Draft | null>(null)
  const [archiving, setArchiving] = useState<string | null>(null)
  const { query, update } = settings
  const conflict = local !== null && latest.version !== local.base.version
  const draft = !latest.canManage || !local || conflict ? begin(latest) : local
  const { stages, replacements } = draft
  const disabled = update.isPending || conflict || query.isError
  const change = (key: string, patch: Partial<SalesStage>) => setLocal({
    ...draft, stages: stages.map(row => row.key === key ? { ...row, ...patch } : row),
  })
  const reorder = (from: number, to: number) => {
    const sorted = [...stages]
    sorted.splice(to, 0, ...sorted.splice(from, 1))
    setLocal({ ...draft, stages: sorted })
  }
  const archive = (key: string, replacement: string) => {
    const next = { ...replacements }
    // An earlier archive may already point to this target.
    for (const [old, target] of Object.entries(next)) if (target === key) next[old] = replacement
    if (replacement && draft.base.stages.some(s => s.key === key)) next[key] = replacement
    setLocal({ ...draft, stages: stages.filter(s => s.key !== key), replacements: next })
    setArchiving(null)
  }
  const valid = SalesStageListSchema.safeParse(stages)
  const dirty = JSON.stringify(stages) !== JSON.stringify(latest.stages)
  const save = () => {
    if (!latest.canManage || disabled || !valid.success) return
    update.mutate({ version: draft.base.version, stages: valid.data, replacements }, {
      onSuccess: () => { setLocal(null); setArchiving(null) },
      onError: () => { void query.refetch() },
    })
  }
  return <div className="max-w-2xl space-y-4">
    {latest.canManage && conflict && local && <section className="space-y-2" role="alert">
      <p>{t('sales.conflict')}</p>
      {local.stages.filter(s => {
        const old = local.base.stages.find(b => b.key === s.key)
        return s.label !== old?.label || s.instruction !== old?.instruction
      }).map(s => <p className="whitespace-pre-wrap break-words" key={s.key}>
        <strong>{salesStageText(t, s, 'label')}</strong> {salesStageText(t, s, 'instruction')}
      </p>)}
      <button className={button} onClick={() => { setLocal(reapplyStageText(local, latest)); setArchiving(null); update.reset() }}>
        {t('sales.reapply')}</button>{' '}
      <button className={button} onClick={() => { setLocal(null); setArchiving(null); update.reset() }}>{t('sales.useLatest')}</button>
    </section>}
    {stages.map((stage, i) => {
      const name = salesStageText(t, stage, 'label')
      const rule = salesStageText(t, stage, 'instruction')
      if (!latest.canManage) return <section className="border-b border-[var(--sep)] py-3" key={stage.key}>
        <h2><LifecycleStageMark stage={stage} /> {name}</h2><p>{rule}</p>
      </section>
      return <fieldset className="min-w-0 space-y-2" disabled={disabled} key={stage.key}>
        <LifecycleStageRow stage={stage} label={name} disabled={disabled} maxLength={80} choices={SALES_MARKS}
          current={stage.mark} choiceLabel={mark => t(`sales.marks.${mark}`)} appearance={mark => ({ ...stage, mark })}
          onMark={mark => change(stage.key, { mark })} onName={label => change(stage.key, { label })}
          onColor={color => change(stage.key, { color })} />
        <label className="block text-sm">{t('sales.guidance')}
          <textarea aria-label={t('sales.guidanceFor', { name })} className="admin-input block w-full" maxLength={800}
            value={rule} onChange={event => change(stage.key, { instruction: event.target.value })} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={i === 0} onClick={() => reorder(i, i - 1)}>{t('sales.up')}</button>
          <button className={button} disabled={i === stages.length - 1} onClick={() => reorder(i, i + 1)}>{t('sales.down')}</button>
          {!['uncontacted', 'cold'].includes(stage.key) &&
            <button className={button} aria-expanded={archiving === stage.key}
              onClick={() => setArchiving(archiving === stage.key ? null : stage.key)}>{t('sales.archive')}</button>}
        </div>
        {archiving === stage.key && <label className="block">{t('sales.replace')}
          <select className="admin-input block w-full" value="" onChange={event =>
            archive(stage.key, event.target.value === '-' ? '' : event.target.value)}>
            <option value="" disabled>{t('sales.choose')}</option>
            {!Object.values(replacements).includes(stage.key) && <option value="-">{t('sales.unused')}</option>}
            {stages.filter(s => s.key !== stage.key).map(s => <option key={s.key} value={s.key}>
              {salesStageText(t, s, 'label')}</option>)}
          </select>
        </label>}
      </fieldset>
    })}
    {latest.canManage && draft.base.stages.filter(old => !stages.some(s => s.key === old.key)).map(old =>
      <label key={old.key} className="block">{t('sales.archived', { name: salesStageText(t, old, 'label') })}
        <select aria-label={t('sales.replace')} className="admin-input block w-full" disabled={disabled}
          value={replacements[old.key] ?? ''} onChange={event => {
            const next = { ...replacements }
            if (event.target.value) next[old.key] = event.target.value
            else delete next[old.key]
            setLocal({ ...draft, replacements: next })
          }}>
          <option value="">{t('sales.unused')}</option>
          {stages.map(s => <option key={s.key} value={s.key}>{salesStageText(t, s, 'label')}</option>)}
        </select>
      </label>)}
    {latest.canManage && <div className="flex flex-wrap gap-2">
      <button className={button} disabled={disabled || stages.length >= 40} onClick={() => setLocal({ ...draft,
        stages: [...stages, { key: 'stage_' + crypto.randomUUID(), label: t('sales.newStage'),
          mark: 'other', color: '#829b9e', instruction: '' }] })}>{t('sales.add')}</button>
      <button className="admin-button admin-button-primary" disabled={disabled || !valid.success || !dirty}
        onClick={save}>{t('sales.save')}</button>
      {dirty && <button className={button} disabled={disabled} onClick={() => { setLocal(null); setArchiving(null); update.reset() }}>
        {t('schedule.cancel')}</button>}
    </div>}
    {!valid.success && latest.canManage && <p role="alert">{t('sales.invalid')}</p>}
    {(update.isError && !conflict || query.isError) && <p role="alert">{t('sales.failed')}{' '}
      <button className={button} onClick={() => void query.refetch()}>{t('history.retry')}</button></p>}
    {update.isSuccess && !dirty && <p role="status">{t('sales.saved')}</p>}
  </div>
}
