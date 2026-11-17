import { Link } from 'react-router-dom'
import { computerPeoplePath } from '../../../navigation/computers'
import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '../../../lib/api-client'
import { useLocalInferenceHosts } from '../../../facades/local-inference/hooks'
import { useExecutors } from '../../../facades/executors/hooks'
import { Notice } from '../../primitives/Notice'
import { PersonalPlanUsage } from './PersonalPlanUsage'
import { localCliWithdrawnWords, localCliWordValues } from './local-cli-words'

type LocalModelNoticeProps = {
  option: AgentModelOption
  /** Closed native details retain their fields but do not read option inventories. */
  enabled?: boolean
  /** A team agent: teammates can talk to it on this computer only while it is shared with the team. */
  teamAgent?: boolean
}

/**
 * What stands between a selected model on the person's own computer and Save,
 * when anything does: a model the computer no longer reports cannot be chosen.
 * Save pins the model, including when it creates the private agent. On a team
 * agent it also says who else can talk to it there, with the doorway to share.
 */
export const LocalModelNotice = ({ option, teamAgent = false, enabled = true }: LocalModelNoticeProps) => {
  const { t } = useTranslation('settingsConnections')
  const hosts = useLocalInferenceHosts(enabled)
  const personalPlan = option.source === 'personal_plan'
  const host = hosts.data?.hosts.find((candidate) => candidate.id === option.localInferenceHostId
    && candidate.role === (personalPlan ? 'chatgpt' : option.localCliEngine ? 'local_cli' : 'local_weights'))
  // Only a CLI choice without its computer's label needs the computer directory.
  const needsComputer = Boolean(option.localCliEngine) && !option.localComputerLabel
  const computers = useExecutors(undefined, enabled && needsComputer)
  // A Claude Code or Codex host is named for its engine; the computer is the one its owner named.
  const computer = option.localComputerLabel
    ?? computers.data?.find((candidate) => candidate.id === host?.executorId)?.label ?? ''
  const shareName = option.localCliEngine ? computer : host?.displayLabel ?? ''
  // Claude Code or Codex answers with its owner's own plan at its provider: never "stays on the computer".
  const cliDisclosure = option.localCliEngine ? <Notice data-testid="local-cli-disclosure" tone="neutral">
    {t('localInference.cli.disclosure', localCliWordValues(option.localCliEngine, computer))}
  </Notice> : null
  const withdrawn = host ? localCliWithdrawnWords(host, computer, t) : null
  const teamShare = host?.executorId && teamAgent ? <p className="text-xs leading-5 text-[color:var(--tx3)]"
      data-testid="local-model-team-share">
      {host.sharedWithTeam
        ? t('localInference.teamShare.shared', { computer: shareName })
        : <>
          {t('localInference.teamShare.notShared', { computer: shareName })}{' '}
          <Link className="underline" to={computerPeoplePath(host.executorId)}>
            {t('localInference.teamShare.share', { computer: shareName })}
          </Link>
        </>}
    </p> : null
  const disclosure = personalPlan
    ? <div className="grid gap-1.5">
      <Notice tone="neutral">{t('localInference.personalPlanDisclosure')}</Notice>
      <PersonalPlanUsage {...(host?.executorId ? {
        computer: { id: host.executorId, label: host.displayLabel },
      } : {})} />
    </div> : cliDisclosure || teamShare ? <div className="grid gap-1.5">{cliDisclosure}{teamShare}</div> : null
  const reported = Boolean(option.localInferenceHostId && option.localManifestDigest)
    && Boolean(host) && !withdrawn
  if (!enabled || hosts.isLoading || reported) return disclosure
  return <div className="grid gap-3">
    {disclosure}
    <Notice tone="warning">{personalPlan ? t('localInference.personalPlanUnavailable')
      : withdrawn ?? t('localInference.binding.modelUnavailable')}</Notice>
  </div>
}
