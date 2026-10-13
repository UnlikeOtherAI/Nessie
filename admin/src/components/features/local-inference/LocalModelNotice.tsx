import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '../../../lib/api-client'
import { useLocalInferenceHosts } from '../../../facades/local-inference/hooks'
import { Notice } from '../../primitives/Notice'
import { PersonalPlanUsage } from './PersonalPlanUsage'

type LocalModelNoticeProps = {
  agentId: string | undefined
  option: AgentModelOption
}

/**
 * What stands between a selected model on the person's own computer and Save,
 * when anything does: a new agent has no id to bind yet, and a model the
 * computer no longer reports cannot be chosen. Otherwise Save pins the model
 * by itself; there is no step on the computer.
 */
export const LocalModelNotice = ({ agentId, option }: LocalModelNoticeProps) => {
  const { t } = useTranslation('settingsConnections')
  const hosts = useLocalInferenceHosts()
  const personalPlan = option.source === 'personal_plan'
  const host = hosts.data?.hosts.find((candidate) => candidate.id === option.localInferenceHostId
    && candidate.role === (personalPlan ? 'chatgpt' : 'local_weights'))
  const disclosure = personalPlan
    ? <div className="grid gap-1.5">
      <Notice tone="neutral">{t('localInference.personalPlanDisclosure')}</Notice>
      <PersonalPlanUsage {...(host?.executorId ? {
        computer: { id: host.executorId, label: host.displayLabel },
      } : {})} />
    </div> : null
  if (!agentId) {
    return <Notice tone="neutral">{t('localInference.binding.createWithHostedModel')}</Notice>
  }
  const reported = Boolean(option.localInferenceHostId && option.localManifestDigest)
    && Boolean(host)
  if (hosts.isLoading || reported) return disclosure
  return <div className="grid gap-3">
    {disclosure}
    <Notice tone="warning">{personalPlan
      ? t('localInference.personalPlanUnavailable') : t('localInference.binding.modelUnavailable')}</Notice>
  </div>
}
