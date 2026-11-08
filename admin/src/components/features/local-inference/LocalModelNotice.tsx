import { Link } from 'react-router-dom'
import { computerPeoplePath } from '../../../navigation/computers'
import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '../../../lib/api-client'
import { useLocalInferenceHosts } from '../../../facades/local-inference/hooks'
import { Notice } from '../../primitives/Notice'
import { PersonalPlanUsage } from './PersonalPlanUsage'

type LocalModelNoticeProps = {
  option: AgentModelOption
  /** A team agent: teammates can talk to it on this computer only while it is shared with the team. */
  teamAgent?: boolean
}

/**
 * What stands between a selected model on the person's own computer and Save,
 * when anything does: a model the computer no longer reports cannot be chosen.
 * Save pins the model, including when it creates the private agent. On a team
 * agent it also says who else can talk to it there, with the doorway to share.
 */
export const LocalModelNotice = ({ option, teamAgent = false }: LocalModelNoticeProps) => {
  const { t } = useTranslation('settingsConnections')
  const hosts = useLocalInferenceHosts()
  const personalPlan = option.source === 'personal_plan'
  const host = hosts.data?.hosts.find((candidate) => candidate.id === option.localInferenceHostId
    && candidate.role === (personalPlan ? 'chatgpt' : option.localCliEngine ? 'local_cli' : 'local_weights'))
  const disclosure = personalPlan
    ? <div className="grid gap-1.5">
      <Notice tone="neutral">{t('localInference.personalPlanDisclosure')}</Notice>
      <PersonalPlanUsage {...(host?.executorId ? {
        computer: { id: host.executorId, label: host.displayLabel },
      } : {})} />
    </div> : host?.executorId && teamAgent ? <p className="text-xs leading-5 text-[color:var(--tx3)]"
      data-testid="local-model-team-share">
      {host.sharedWithTeam
        ? t('localInference.teamShare.shared', { computer: host.displayLabel })
        : <>
          {t('localInference.teamShare.notShared', { computer: host.displayLabel })}{' '}
          <Link className="underline" to={computerPeoplePath(host.executorId)}>
            {t('localInference.teamShare.share', { computer: host.displayLabel })}
          </Link>
        </>}
    </p> : null
  const reported = Boolean(option.localInferenceHostId && option.localManifestDigest)
    && Boolean(host)
  if (hosts.isLoading || reported) return disclosure
  return <div className="grid gap-3">
    {disclosure}
    <Notice tone="warning">{personalPlan
      ? t('localInference.personalPlanUnavailable') : t('localInference.binding.modelUnavailable')}</Notice>
  </div>
}
