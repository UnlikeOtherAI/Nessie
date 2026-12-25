import { useTranslation } from 'react-i18next'
import type { ProjectKickoff } from '@nessie/schemas'

import {
  useProjectQualityReadiness,
  useUpdateProjectQualityReadiness,
} from '../../../facades/projects/quality-readiness'
import { Button } from '../../primitives/Button'
import { FormError } from '../../shared/FormActions'
import { DashboardSectionCard } from './DashboardSectionCard'
import { useProjectKickoff } from './useProjectKickoff'

type ProjectKickoffCardProps = {
  className?: string
  projectId: string
}

const KickoffCard = ({
  canManage, className, kickoff, projectId,
}: ProjectKickoffCardProps & { canManage: boolean; kickoff: ProjectKickoff }) => {
  const { t } = useTranslation('projects')
  const interview = useProjectKickoff(projectId, kickoff)
  const dismiss = useUpdateProjectQualityReadiness(projectId)
  const error = interview.failed ? t('kickoff.failed') : dismiss.isError ? t('qualityReadiness.updateFailed') : undefined

  return (
    <DashboardSectionCard className={className} title={t('kickoff.title')}>
      <div className="grid gap-3 px-2 pb-2" data-project-kickoff={kickoff.started ? 'started' : 'offered'}>
        <p className="max-w-prose text-sm leading-5 text-[color:var(--tx2)]">
          {t(kickoff.started ? 'kickoff.startedDescription' : 'kickoff.description', { agent: kickoff.agentName })}
        </p>
        <FormError>{error}</FormError>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="min-h-11 sm:min-h-8"
            compact
            loading={interview.pending}
            onClick={() => void interview.open()}
            variant="primary"
          >
            {t(kickoff.started ? 'kickoff.continue' : 'kickoff.start')}
          </Button>
          {canManage ? (
            <button
              className="min-h-11 rounded-md px-2 text-xs text-[color:var(--tx3)] hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)] sm:min-h-8"
              disabled={dismiss.isPending || interview.pending}
              onClick={() => dismiss.mutate({ dismissCheckId: 'project_brief' })}
              type="button"
            >
              {t('qualityReadiness.notNeeded')}
            </button>
          ) : null}
        </div>
      </div>
    </DashboardSectionCard>
  )
}

/**
 * A new project's first step: the interview its lead agent runs, which ends in
 * a brief, a decision log and an architecture in Docs
 * (docs/standards/project-kickoff.md). The server offers it only while the
 * project has no brief and only when pressing the button would work, so there
 * is no disabled state to explain.
 */
export const ProjectKickoffCard = ({ className, projectId }: ProjectKickoffCardProps) => {
  const { data } = useProjectQualityReadiness(projectId)
  if (!data?.kickoff) return null
  return <KickoffCard canManage={data.canManage} className={className} kickoff={data.kickoff} projectId={projectId} />
}
