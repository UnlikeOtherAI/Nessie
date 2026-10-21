import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'


import { ModelChoicesScreen } from '../../components/features/inference-models/home/ModelChoicesScreen'
import { draftWrite, type TiersDraft } from '../../components/features/model-tiers/model-tiers-draft'
import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useModelTierSettings, useSaveModelTierSettings } from '../../facades/inference-models/model-tiers'
import type { ModelsScope } from '../../components/features/inference-models/home/models-home-model'
import type { AdminScope } from '../../lib/admin-scope'
import { toChoicesSettings } from './choices-settings'
import { modelsHomePath, useModelsScope } from './useModelsScope'

type EditorProps = { modelsScope: ModelsScope; scope: AdminScope; scopeValue: string }

/**
 * The Simple choices screen over its facades for one resolved scope: read,
 * and write the whole ladder each time it changes; the screen drops its draft
 * once the server holds what it says. Exported for fixtures that mount the
 * editor without the scope switch.
 */
export const ModelChoicesEditor = ({ modelsScope, scope, scopeValue }: EditorProps) => {
  const { t: tiersT } = useTranslation('modelTiers')
  const navigate = useOpenRoute()
  const scopeKind = scope.kind === 'team' ? 'team' : 'organization'
  const teamId = scope.kind === 'team' ? scope.teamId : undefined
  const settings = useModelTierSettings(scopeKind, teamId)
  const save = useSaveModelTierSettings()
  const onBack = () => navigate(modelsHomePath(scopeValue))
  const onSave = (draft: TiersDraft) => save.mutateAsync(draftWrite(draft, scopeKind, teamId))

  if (!settings.data) {
    return (
      <SettingsPanel backLabel={tiersT('settings.title')} onBack={onBack} title={tiersT('settings.title')}>
        <QueryState errorLabel={tiersT('settings.loadFailed')} loadingLabel={tiersT('settings.loading')} query={settings}>
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
  }

  return (
    <ModelChoicesScreen
      onBack={onBack}
      onSave={onSave}
      scope={modelsScope}
      settings={toChoicesSettings(settings.data)}
    />
  )
}

/**
 * Simple choices (`/admin/models/choices?scope=`): the ladder one scope
 * offers people instead of model names, pushed from AI models and returning
 * to it at the same scope. The scope resolves exactly as the home's does.
 */
export const ModelChoicesPage = () => {
  const { t: pagesT } = useTranslation('operations')
  const { t: choicesT } = useTranslation('aiModels')
  const { resolution, scopeOf, strip } = useModelsScope()
  if (resolution.status !== 'ready') {
    return (
      <AdminScopeNotice
        host={{ tabs: strip, title: choicesT('choices.title') }}
        refusal={pagesT('adminPages.modelsRefusal')}
        resolution={resolution}
        title={choicesT('choices.title')}
      />
    )
  }
  return (
    <ModelChoicesEditor
      key={resolution.option.value}
      modelsScope={scopeOf(resolution.scope)}
      scope={resolution.scope}
      scopeValue={resolution.option.value}
    />
  )
}
