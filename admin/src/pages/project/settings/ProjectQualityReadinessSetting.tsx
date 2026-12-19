import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormError } from '../../../components/shared/FormActions'
import { SwitchRow } from '../../../components/shared/SwitchRow'
import {
  useProjectQualityReadiness,
  useUpdateProjectQualityReadiness,
} from '../../../facades/projects/quality-readiness'

type ProjectQualityReadinessSettingProps = {
  canModify: boolean
  projectId: string
}

/**
 * Lets project managers enable or hide software quality & trackability notices
 * on Overview and restore any individual checks previously marked "Not needed".
 */
export const ProjectQualityReadinessSetting = ({
  canModify,
  projectId,
}: ProjectQualityReadinessSettingProps) => {
  const { t } = useTranslation('projects')
  const { data } = useProjectQualityReadiness(projectId)
  const update = useUpdateProjectQualityReadiness(projectId)
  const [error, setError] = useState<string | null>(null)

  if (!data) return null
  const dismissed = data.checks.filter((item) => item.status === 'dismissed')

  return (
    <div className="grid gap-3">
      <SwitchRow
        checked={data.isSoftwareProject}
        description={t('qualityReadiness.settingsDescription')}
        disabled={!canModify || update.isPending}
        label={t('qualityReadiness.settingsLabel')}
        onChange={(checked) => {
          setError(null)
          update.mutate(
            checked ? { enabled: true, hidden: false } : { hidden: true },
            { onError: () => setError(t('qualityReadiness.updateFailed')) },
          )
        }}
      />
      {dismissed.length > 0 ? (
        <div className="grid gap-1.5 pl-1">
          <p className="text-xs font-medium text-[color:var(--tx2)]">
            {t('qualityReadiness.dismissedHeading')}
          </p>
          <ul className="grid gap-1">
            {dismissed.map((item) => (
              <li
                className="flex flex-wrap items-center justify-between gap-2 text-sm text-[color:var(--tx2)]"
                key={item.id}
              >
                <span>{t(`qualityReadiness.items.${item.id}.title`)}</span>
                {canModify ? (
                  <button
                    className="admin-button admin-button-secondary admin-button-compact min-h-11 sm:min-h-8"
                    disabled={update.isPending}
                    onClick={() => {
                      setError(null)
                      update.mutate(
                        { restoreCheckId: item.id },
                        { onError: () => setError(t('qualityReadiness.updateFailed')) },
                      )
                    }}
                    type="button"
                  >
                    {t('qualityReadiness.restore')}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <FormError>{error ?? undefined}</FormError>
    </div>
  )
}
