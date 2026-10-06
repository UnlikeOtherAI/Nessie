import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { ModelChoicesScreen } from '../../components/features/inference-models/home/ModelChoicesScreen'
import { draftWrite, type TiersDraft } from '../../components/features/model-tiers/model-tiers-draft'
import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import { Notice } from '../../components/primitives/Notice'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useModelTierSettings, useSaveModelTierSettings } from '../../facades/inference-models/model-tiers'
import type { ModelsScope } from '../../components/features/inference-models/home/models-home-model'
import type { AdminScope } from '../../lib/admin-scope'
import { toChoicesSettings } from './choices-settings'
import { modelsHomePath, useModelsScope } from './useModelsScope'

type EditorProps = { modelsScope: ModelsScope; scope: AdminScope; scopeValue: string }

/**
 * The Simple choices screen over its facades for one resolved scope: read,
 * save as one write, and start the draft again from what the server now
 * holds. Exported for fixtures that mount the editor without the scope switch.
 */
export const ModelChoicesEditor = ({ modelsScope, scope, scopeValue }: EditorProps) => {
  const { t: tiersT } = useTranslation('modelTiers')
  const navigate = useNavigate()
  const scopeKind = scope.kind === 'team' ? 'team' : 'organization'
  const teamId = scope.kind === 'team' ? scope.teamId : undefined
  const settings = useModelTierSettings(scopeKind, teamId)
  const save = useSaveModelTierSettings()
  const [message, setMessage] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null)
  const onBack = () => navigate(modelsHomePath(scopeValue))

  const onSave = (draft: TiersDraft) => {
    setMessage(null)
    save.mutate(draftWrite(draft, scopeKind, teamId), {
      onError: (cause) => setMessage({ text: formErrorMessage(cause, tiersT('settings.saveFailed')), tone: 'danger' }),
      onSuccess: () => setMessage({ text: tiersT('settings.saved'), tone: 'success' }),
    })
  }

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
      // A saved answer restarts the draft from what the server now holds.
      key={JSON.stringify(settings.data.own)}
      notice={message ? (
        <Notice role={message.tone === 'danger' ? 'alert' : 'status'} size="sm" tone={message.tone}>{message.text}</Notice>
      ) : null}
      onBack={onBack}
      onSave={onSave}
      saving={save.isPending}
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
