import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import {
  ModelProfilesScreen,
  type ProfileEdit,
  type ProfileModelOption,
  type ProfileRow,
} from '../../components/features/inference-models/home/ModelProfilesScreen'
import { Notice } from '../../components/primitives/Notice'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import {
  useApproveCuratedProfile,
  useCuratedProfiles,
  useEnabledModelOptions,
  useSaveCuratedProfile,
  type CuratedProfile,
  type ProfileDraft,
} from '../../facades/inference-profiles/hooks'
import { modelsHomePath } from './useModelsScope'

/** A stored profile as the table reads it; the model's names come from the catalogue when it lists the pair. */
export const toProfileRow = (profile: CuratedProfile, models: readonly ProfileModelOption[]): ProfileRow => {
  const stage = profile.routeGraph.stages[0]
  const provider = stage?.provider ?? ''
  const model = stage?.model ?? ''
  const option = models.find((candidate) => candidate.provider === provider && candidate.model === model)
  return {
    dataHandling: profile.dataHandling ?? '',
    displayName: option?.displayName ?? model,
    enabled: profile.enabled,
    guidance: profile.guidance ?? '',
    id: profile.id,
    intendedUses: profile.intendedUses ?? '',
    latencyExpectation: profile.latencyExpectation ?? '',
    limitations: profile.limitations ?? '',
    model,
    multiStage: profile.mode !== 'single' || profile.routeGraph.stages.length > 1,
    name: profile.label,
    provider,
    providerDisplayName: option?.providerDisplayName ?? provider,
    status: profile.lifecycleStatus === 'draft' ? 'waiting' : profile.lifecycleStatus === 'deprecated' ? 'deprecated' : 'approved',
  }
}

const toDraft = (edit: ProfileEdit): ProfileDraft => ({
  dataHandling: edit.dataHandling,
  enabled: edit.enabled,
  guidance: edit.guidance,
  intendedUses: edit.intendedUses,
  label: edit.name,
  latencyExpectation: edit.latencyExpectation,
  limitations: edit.limitations,
  model: edit.model,
  provider: edit.provider,
})

/**
 * Model profiles (`/admin/models/profiles`): the organisation's named models
 * for kinds of work, pushed from AI models. Owners and admins only, like the
 * home that opens it.
 */
export const ModelProfilesPage = () => {
  const { t } = useTranslation('aiModels')
  const navigate = useNavigate()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const profiles = useCuratedProfiles(isOrganizationAdmin)
  const models = useEnabledModelOptions(isOrganizationAdmin)
  const save = useSaveCuratedProfile()
  const approve = useApproveCuratedProfile()
  const [message, setMessage] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null)
  const onBack = () => navigate(modelsHomePath('organisation'))

  if (!isOrganizationAdmin) {
    return (
      <SettingsPanel backLabel={t('profiles.back')} onBack={onBack} title={t('profiles.title')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('profiles.refused')}</p>
      </SettingsPanel>
    )
  }

  if (!profiles.data) {
    return (
      <SettingsPanel backLabel={t('profiles.back')} onBack={onBack} title={t('profiles.title')}>
        <QueryState errorLabel={t('profiles.loadFailed')} loadingLabel={t('profiles.loading')} query={profiles}>
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
  }

  const options: ProfileModelOption[] = (models.data ?? []).map((model) => ({
    displayName: model.displayName,
    model: model.model,
    provider: model.provider,
    providerDisplayName: model.providerDisplayName,
  }))
  const rows = profiles.data.map((profile) => toProfileRow(profile, options))

  const onSave = (edit: ProfileEdit, id?: string): Promise<boolean> => new Promise((resolve) => {
    setMessage(null)
    const profile = id ? profiles.data?.find((candidate) => candidate.id === id) : undefined
    save.mutate({ ...(profile ? { profile } : {}), draft: toDraft(edit) }, {
      onError: (cause) => {
        setMessage({ text: formErrorMessage(cause, t('profiles.saveFailed')), tone: 'danger' })
        resolve(false)
      },
      onSuccess: () => {
        setMessage({ text: t('profiles.saved'), tone: 'success' })
        resolve(true)
      },
    })
  })

  const onApprove = (id: string) => {
    setMessage(null)
    approve.mutate(id, {
      onError: (cause) => setMessage({ text: formErrorMessage(cause, t('profiles.approveFailed')), tone: 'danger' }),
      onSuccess: () => setMessage({ text: t('profiles.approved'), tone: 'success' }),
    })
  }

  return (
    <ModelProfilesScreen
      models={options}
      notice={message ? (
        <Notice role={message.tone === 'danger' ? 'alert' : 'status'} size="sm" tone={message.tone}>{message.text}</Notice>
      ) : null}
      onApprove={onApprove}
      onBack={onBack}
      onSave={onSave}
      profiles={rows}
      saving={save.isPending || approve.isPending}
    />
  )
}
