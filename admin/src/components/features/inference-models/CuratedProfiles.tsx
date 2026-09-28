import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { useApproveCuratedProfile, useCuratedProfiles, useProfileModelSearch, useSaveCuratedProfile,
  type CuratedProfile, type ProfileDraft } from '../../../facades/inference-profiles/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { DeploymentModelRecord } from '../../../facades/inference-models/hooks'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'

const STARTERS = ['Discovery', 'Planning', 'Production', 'Visual', 'Review'] as const

const initialDraft = (profile?: CuratedProfile, starter?: { label: string; guidance: string }): ProfileDraft => ({
  label: profile?.label ?? starter?.label ?? '',
  enabled: profile?.enabled ?? true,
  guidance: profile?.guidance ?? starter?.guidance ?? '',
  intendedUses: profile?.intendedUses ?? '',
  limitations: profile?.limitations ?? '',
  costSource: profile?.costSource ?? '',
  costUnit: profile?.costUnit ?? '',
  pricingCurrency: profile?.pricingCurrency ?? '',
  pricingAsOf: profile?.pricingAsOf ?? '',
  ...(profile?.estimatedUnitCost === undefined ? {} : { estimatedUnitCost: profile.estimatedUnitCost }),
  latencyExpectation: profile?.latencyExpectation ?? '',
  dataHandling: profile?.dataHandling ?? '',
  provider: profile?.routeGraph.stages[0]?.provider ?? '',
  model: profile?.routeGraph.stages[0]?.model ?? '',
})

type Editor = { profile?: CuratedProfile; draft: ProfileDraft }

/** A curated task route belongs beside the deployment's actual model catalogue. */
export const CuratedProfiles = ({ models }: { models: DeploymentModelRecord[] }) => {
  const { t } = useTranslation('settingsConnections')
  const starters = STARTERS.map((key) => ({
    label: t(`curatedProfiles.starter${key}`),
    guidance: t(`curatedProfiles.starter${key}Guidance`),
  }))
  const query = useCuratedProfiles(true)
  const save = useSaveCuratedProfile()
  const approve = useApproveCuratedProfile()
  const [editor, setEditor] = useState<Editor | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pendingApproval, setPendingApproval] = useState<string | null>(null)
  const [modelSearch, setModelSearch] = useState('')
  const searchedModels = useProfileModelSearch(useDebouncedValue(modelSearch, 200))

  const chooseModel = (value: string) => {
    const [provider, model] = value.split('\u0000')
    setEditor((current) => current ? { ...current, draft: { ...current.draft,
      provider: provider ?? '', model: model ?? '' } } : null)
  }
  const update = (key: keyof ProfileDraft, value: string | boolean | number | undefined) => {
    setEditor((current) => current ? { ...current,
      draft: { ...current.draft, [key]: value } } : null)
  }
  const submit = () => {
    if (!editor) return
    setError(null)
    save.mutate({ ...(editor.profile ? { profile: editor.profile } : {}), draft: editor.draft }, {
      onError: (reason) => setError(formErrorMessage(reason, t('curatedProfiles.saveError'))),
      onSuccess: () => setEditor(null),
    })
  }
  const active = query.data?.filter((profile) => profile.enabled && profile.lifecycleStatus === 'approved'
    && profile.mode === 'single' && profile.routeGraph.stages.length === 1) ?? []
  const choices = modelSearch.trim() ? searchedModels.data ?? [] : models.filter((model) => model.enabled)
  const selectedPair = editor ? `${editor.draft.provider}\u0000${editor.draft.model}` : ''
  const selectedVisible = choices.some((model) => `${model.provider}\u0000${model.model}` === selectedPair)

  return <section aria-labelledby="curated-profiles-title" className="grid gap-3 border-b border-[color:var(--sep)] pb-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-base font-semibold" id="curated-profiles-title">{t('curatedProfiles.title')}</h2>
        <p className="text-sm text-[color:var(--tx2)]">{t('curatedProfiles.description')}</p>
      </div>
      <button className="admin-button admin-button-primary admin-button-compact" onClick={() => {
        setError(null)
        setEditor({ draft: initialDraft() })
      }} type="button">{t('curatedProfiles.new')}</button>
    </div>
    <QueryState query={query} loadingLabel={t('curatedProfiles.loading')} errorLabel={t('curatedProfiles.unavailable')}>
      {() => <>
        {active.length === 0 ? <p className="text-sm text-[color:var(--tx2)]">{t('curatedProfiles.empty')}</p> : null}
        {query.data && query.data.length < 5 ? <div className="flex flex-wrap gap-2"
          aria-label={t('curatedProfiles.suggested')}>
          {starters.filter((starter) => !query.data?.some((profile) => profile.label === starter.label))
            .map((starter) =>
            <button className="admin-button admin-button-secondary admin-button-compact" key={starter.label}
              onClick={() => { setError(null); setEditor({ draft: initialDraft(undefined, starter) }) }} type="button">
              {starter.label}
            </button>)}
        </div> : null}
        <ul className="divide-y divide-[color:var(--sep)]">
          {query.data?.map((profile) => <li className="flex flex-wrap items-start justify-between gap-3 py-3" key={profile.id}>
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-medium">{profile.label} <span className="text-xs font-normal text-[color:var(--tx2)]">· {t(`curatedProfiles.lifecycle.${profile.lifecycleStatus}`)}{profile.enabled ? '' : ` · ${t('curatedProfiles.disabled')}`}</span></div>
              <p className="text-[color:var(--tx2)]">{profile.guidance || t('curatedProfiles.noGuidance')}</p>
              <p className="text-xs text-[color:var(--tx3)]">{profile.routeGraph.stages.map((stage) => `${stage.provider} / ${stage.model}`).join(', ')}{profile.currentRevisionId ? ` · ${t('curatedProfiles.revision', { revision: profile.currentRevisionId.slice(0, 8) })}` : ''}</p>
              {profile.mode !== 'single' || profile.routeGraph.stages.length > 1
                ? <p className="text-xs text-[color:var(--tx2)]">{t('curatedProfiles.multiStage')}</p> : null}
            </div>
            <div className="flex gap-2">
              {profile.lifecycleStatus === 'draft' ? <button className="admin-button admin-button-secondary admin-button-compact"
                disabled={approve.isPending} onClick={() => {
                  setError(null)
                  setPendingApproval(profile.id)
                  approve.mutate(profile.id, { onError: (reason) => setError(formErrorMessage(reason, t('curatedProfiles.approveError'))),
                    onSettled: () => setPendingApproval(null) })
                }} type="button">{pendingApproval === profile.id ? t('curatedProfiles.approving') : t('curatedProfiles.approve')}</button> : null}
              <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => {
                setError(null)
                setEditor({ profile, draft: initialDraft(profile) })
              }} type="button">{t('curatedProfiles.edit')}</button>
            </div>
          </li>)}
        </ul>
      </>}
    </QueryState>
    {!editor ? <FormError>{error}</FormError> : null}
    <Dialog open={Boolean(editor)} onClose={() => setEditor(null)} title={t(editor?.profile ? 'curatedProfiles.editTitle' : 'curatedProfiles.newTitle')} size="lg">
      {editor ? <form className="grid gap-3 p-4" onSubmit={(event) => { event.preventDefault(); submit() }}>
        <label className="grid gap-1 text-sm">{t('curatedProfiles.name')}<input className="admin-input" maxLength={100} required value={editor.draft.label}
          onChange={(event) => update('label', event.target.value)} /></label>
        <label className="grid gap-1 text-sm">{t('curatedProfiles.findModelLabel')}<input className="admin-input"
          placeholder={t('curatedProfiles.findModelPlaceholder')} type="search" value={modelSearch}
          onChange={(event) => setModelSearch(event.target.value)} /></label>
        <label className="grid gap-1 text-sm">{t('curatedProfiles.route')}<select className="admin-input"
          disabled={Boolean(editor.profile && (editor.profile.mode !== 'single' || editor.profile.routeGraph.stages.length > 1))}
          required value={selectedPair}
          onChange={(event) => chooseModel(event.target.value)}>
          <option value="">{t('curatedProfiles.chooseModel')}</option>
          {!selectedVisible && selectedPair ? <option value={selectedPair}>{editor.draft.provider} / {editor.draft.model} ({t('curatedProfiles.current')})</option> : null}
          {choices.map((model) => <option key={`${model.provider}/${model.model}`} value={`${model.provider}\u0000${model.model}`}>
            {model.providerDisplayName} / {model.displayName}</option>)}
        </select></label>
        <p className="text-xs text-[color:var(--tx2)]">{editor.profile && (editor.profile.mode !== 'single'
          || editor.profile.routeGraph.stages.length > 1)
          ? t('curatedProfiles.multiStage') : t('curatedProfiles.findModel')}</p>
        <label className="grid gap-1 text-sm">{t('curatedProfiles.guidance')}<textarea className="admin-input" rows={3} value={editor.draft.guidance}
          onChange={(event) => update('guidance', event.target.value)} /></label>
        <label className="grid gap-1 text-sm">{t('curatedProfiles.intendedUses')}<input className="admin-input" value={editor.draft.intendedUses}
          onChange={(event) => update('intendedUses', event.target.value)} /></label>
        <label className="grid gap-1 text-sm">{t('curatedProfiles.limitations')}<input className="admin-input" value={editor.draft.limitations}
          onChange={(event) => update('limitations', event.target.value)} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">{t('curatedProfiles.costSource')}<input className="admin-input" value={editor.draft.costSource}
            onChange={(event) => update('costSource', event.target.value)} /></label>
          <label className="grid gap-1 text-sm">{t('curatedProfiles.costUnit')}<input className="admin-input" placeholder={t('curatedProfiles.costUnitExample')} value={editor.draft.costUnit}
            onChange={(event) => update('costUnit', event.target.value)} /></label>
          <label className="grid gap-1 text-sm">{t('curatedProfiles.pricingCurrency')}<input className="admin-input"
            maxLength={12} placeholder="USD" value={editor.draft.pricingCurrency}
            onChange={(event) => update('pricingCurrency', event.target.value)} /></label>
          <label className="grid gap-1 text-sm">{t('curatedProfiles.pricingAsOf')}<input className="admin-input"
            type="date" value={editor.draft.pricingAsOf.slice(0, 10)}
            onChange={(event) => update('pricingAsOf', event.target.value
              ? new Date(`${event.target.value}T00:00:00.000Z`).toISOString() : '')} /></label>
          <label className="grid gap-1 text-sm">{t('curatedProfiles.estimatedUnitCost')}<input className="admin-input" min="0" step="any" type="number"
            value={editor.draft.estimatedUnitCost ?? ''} onChange={(event) => update('estimatedUnitCost', event.target.value === '' ? undefined : Number(event.target.value))} /></label>
          <label className="grid gap-1 text-sm">{t('curatedProfiles.latency')}<input className="admin-input" value={editor.draft.latencyExpectation}
            onChange={(event) => update('latencyExpectation', event.target.value)} /></label>
        </div>
        <label className="grid gap-1 text-sm">{t('curatedProfiles.dataHandling')}<input className="admin-input" value={editor.draft.dataHandling}
          onChange={(event) => update('dataHandling', event.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input checked={editor.draft.enabled} type="checkbox"
          onChange={(event) => update('enabled', event.target.checked)} />{t('curatedProfiles.enabled')}</label>
        <FormError>{error}</FormError>
        <div className="flex justify-end gap-2"><button className="admin-button admin-button-secondary" onClick={() => setEditor(null)} type="button">{t('curatedProfiles.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={save.isPending || !editor.draft.provider || !editor.draft.model}
            type="submit">{t(save.isPending ? 'curatedProfiles.saving' : 'curatedProfiles.save')}</button></div>
      </form> : null}
    </Dialog>
  </section>
}
