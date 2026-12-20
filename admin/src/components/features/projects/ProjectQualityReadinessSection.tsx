import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { ProjectQualityCheckItem } from '@nessie/schemas'
import { FormError } from '../../shared/FormActions'
import {
  useProjectQualityReadiness,
  useUpdateProjectQualityReadiness,
} from '../../../facades/projects/quality-readiness'
import { projectSettingsPath } from '../../../navigation/project-sections'
import { DashboardSectionCard } from './DashboardSectionCard'
import { visibleMissingQualityChecks } from './project-dashboard-data'

type ProjectQualityReadinessSectionProps = {
  className?: string
  projectId: string
}

/**
 * Software quality & trackability notifications on the project Overview.
 * Appears only for software projects with at least one missing signal (bug
 * tracking, crash reporting, server monitoring, product analytics, live
 * verification, or development.md). Every row offers a direct doorway to fix it
 * and a one-click "Not needed" dismiss so it never nags once addressed.
 */
export const ProjectQualityReadinessSection = ({
  className,
  projectId,
}: ProjectQualityReadinessSectionProps) => {
  const { t } = useTranslation('projects')
  const { data } = useProjectQualityReadiness(projectId)
  const update = useUpdateProjectQualityReadiness(projectId)
  const [error, setError] = useState<string | null>(null)

  if (!data) return null
  const missing = visibleMissingQualityChecks(data.isSoftwareProject, data.checks)
  if (missing.length === 0) return null

  const dismiss = (checkId: ProjectQualityCheckItem['id']) => {
    setError(null)
    update.mutate(
      { dismissCheckId: checkId },
      { onError: () => setError(t('qualityReadiness.updateFailed')) },
    )
  }

  const hideProject = () => {
    setError(null)
    update.mutate(
      { hidden: true },
      { onError: () => setError(t('qualityReadiness.updateFailed')) },
    )
  }

  return (
    <DashboardSectionCard
      className={className}
      count={missing.length}
      links={data.canManage
        ? [{ label: t('qualityReadiness.manage'), to: projectSettingsPath(projectId, 'general') }]
        : undefined}
      title={t('qualityReadiness.title')}
    >
      <p className="px-2 pb-2 text-xs text-[color:var(--tx3)]">
        {t('qualityReadiness.subtitle')}
      </p>
      {error ? <div className="px-2 pb-2"><FormError>{error}</FormError></div> : null}
      <ul
        aria-label={t('qualityReadiness.listLabel')}
        className="divide-y divide-[color:var(--sep)]"
        data-quality-readiness-list
      >
        {missing.map((item) => (
          <li
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-2 py-2.5"
            data-quality-check={item.id}
            key={item.id}
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span
                aria-hidden="true"
                className="mt-1.5 block h-2 w-2 shrink-0 rounded-full bg-[color:var(--warning-text)]"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-[color:var(--tx)]">
                  {t(`qualityReadiness.items.${item.id}.title`)}
                </p>
                <p className="text-xs leading-5 text-[color:var(--tx2)]">
                  {t(`qualityReadiness.items.${item.id}.description`)}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Link
                className="admin-button admin-button-secondary admin-button-compact min-h-11 sm:min-h-8"
                to={item.actionHref}
              >
                {t(`qualityReadiness.items.${item.id}.action`)}
              </Link>
              {data.canManage ? (
                <button
                  className="min-h-11 rounded-md px-2 text-xs text-[color:var(--tx3)] hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)] sm:min-h-8"
                  disabled={update.isPending}
                  onClick={() => dismiss(item.id)}
                  type="button"
                >
                  {t('qualityReadiness.notNeeded')}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {data.canManage ? (
        <div className="mt-1 flex justify-end border-t border-[color:var(--sep)] px-2 pt-2">
          <button
            className="min-h-11 rounded-md px-2 text-xs text-[color:var(--tx3)] hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)] sm:min-h-8"
            disabled={update.isPending}
            onClick={hideProject}
            type="button"
          >
            {t('qualityReadiness.notSoftwareProject')}
          </button>
        </div>
      ) : null}
    </DashboardSectionCard>
  )
}
