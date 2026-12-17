import type { LiveVerificationAuthority as Authority, LiveVerificationFlow, LiveVerificationProof, LiveVerificationState } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAdmittedQuery, useApiMutation } from '../../../facades/shared/api-hooks'
import { projectSettingsPath } from '../../../navigation/project-sections'
import { Pill } from '../../primitives/Pill'
import { Card } from '../../shared/Card'
import { LiveVerificationPill } from './LiveVerificationPill'
import { LiveObservedFlows, type ObservedFlow } from './LiveObservedFlows'
import { LiveVerificationAuthority } from './LiveVerificationAuthority'

type Verification = {
  projectId: string
  environment: string | null
  state: LiveVerificationState
  proof: LiveVerificationProof | null
  authority: Authority | null
  mergeRecorder?: string
  standaloneMergeAllowed?: boolean
  canRecheck?: boolean
  testingAgents?: { id: string; name: string }[]
  observations: ObservedFlow[]
}

export function LiveVerificationPanel({ taskId, canCheck = false }: { taskId: string; canCheck?: boolean }) {
  const { t } = useTranslation('projects')
  const path = `/api/v1/tasks/${taskId}/live-verification`
  const verification = useAdmittedQuery<Verification | null>({
    queryKey: generation => ['live-verification', generation, taskId],
    path,
  })
  const check = useApiMutation({
    mutationFn: (api, observations: Omit<LiveVerificationFlow, 'title'>[] | undefined) => api.post(`${path}/check`,
      observations ? { observations, expectedDeployedSha: verification.data?.proof?.deployedSha } : {}),
    onSuccess: () => { void verification.refetch() },
  })
  const result = verification.data
  if (!result) return null
  const { state, proof } = result
  return <Card className="mb-4 grid min-w-0 gap-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">{t('verification.title')}</h3>
      <LiveVerificationPill state={state} />
    </div>
    {state !== 'verified' ? <p className="text-sm text-[color:var(--tx2)]">{t(`verification.help.${state}`)}</p> : null}
    {canCheck && result.testingAgents ? <LiveVerificationAuthority key={path} path={path} settings={result.authority}
      agents={result.testingAgents} standaloneMergeAllowed={!!result.standaloneMergeAllowed}
      refresh={() => { void verification.refetch() }} /> : null}
    {result.authority?.merge && (!proof || proof.mergeAttestationId) ? <p className="text-sm text-[color:var(--tx2)]">
      {result.mergeRecorder ? t('verification.authority.recordedBy', { name: result.mergeRecorder })
        : t('verification.authority.recorded')} · {t('verification.authority.hostUnconfirmed')}</p> : null}
    {result.standaloneMergeAllowed && proof?.deploymentIssue === 'revision_mismatch' && proof.mergeAttestationId ?
      <p className="text-sm">{t('verification.authority.replacementHelp')}</p> : null}
    {result.environment || proof ? <dl className="grid gap-2 text-sm">
      {result.environment ? <div><dt className="text-[color:var(--tx2)]">{t('verification.environment')}</dt>
        <dd className="break-all"><a href={result.environment} target="_blank" rel="noreferrer">{result.environment}</a></dd></div> : null}
      {proof ? <div><dt className="text-[color:var(--tx2)]">{t('verification.merged')}</dt>
        <dd><code title={proof.mergedSha}>{proof.mergedSha.slice(0, 12)}</code></dd></div> : null}
      {proof?.deployedSha ? <div><dt className="text-[color:var(--tx2)]">{t('verification.deployed')}</dt>
        <dd><code title={proof.deployedSha}>{proof.deployedSha.slice(0, 12)}</code></dd></div> : null}
    </dl> : null}
    {proof?.flows.length ? <ul className="grid gap-2">
      {proof.flows.map(flow => <li key={flow.evalId} className="min-w-0 break-words text-sm">
        <div className="flex flex-wrap items-center gap-2"><strong>{flow.title}</strong>
          <Pill uppercase={false} tone={flow.outcome === 'passed' ? 'success' : flow.outcome === 'failed' ? 'danger' : 'warning'}>
            {t(`verification.outcomes.${flow.outcome}`)}
          </Pill>
        </div>
        {flow.reason ? <div>{t(`verification.reasons.${flow.reason}`)}</div> : null}
        <p className="whitespace-pre-wrap text-[color:var(--tx2)]">{flow.detail}</p>
      </li>)}
    </ul> : null}
    {canCheck && result.testingAgents && proof?.deployedSha && !proof.deploymentIssue && state !== 'verified' && result.observations?.length
      ? <LiveObservedFlows flows={result.observations} key={proof.deployedSha} pending={check.isPending}
          submit={check.mutate} /> : null}
    {check.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{t('verification.checkError')}</p> : null}
    {state === 'target_required' ? <Link to={projectSettingsPath(result.projectId, 'verification')}>
      {t('verification.openSettings')}
    </Link> : canCheck && result.canRecheck !== false ? <div>
      <button className="admin-button admin-button-secondary" disabled={check.isPending}
        onClick={() => check.mutate(undefined)} type="button">{t('verification.check')}</button>
    </div> : null}
  </Card>
}
