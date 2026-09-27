import { useTranslation } from 'react-i18next'
import { useGeneralizeDemonstration, type DemonstrationRecord } from '../../../facades/demonstrations/hooks'
import { ColumnBrowserColumn } from '../../shared/column-browser/ColumnBrowserColumn'
import { EmptyState } from '../../shared/EmptyState'
import { FormError } from '../../shared/FormActions'
import { Row, RowList } from '../../shared/RowList'
import { Pill } from '../../primitives/Pill'

import { formatRelativeTime, formatTimestamp } from './presentation'

type DemonstrationDraftsColumnProps = {
  demonstrations: DemonstrationRecord[]
  onBack: () => void
  onReview: (workflowTemplateId: string) => void
}

/** A doorway into the ordinary Workflow review surface, not a second library. */
export const DemonstrationDraftsColumn = ({
  demonstrations,
  onBack,
  onReview,
}: DemonstrationDraftsColumnProps) => {
  const { t } = useTranslation('workflows')
  const generalizeDemonstration = useGeneralizeDemonstration()

  return (
    <ColumnBrowserColumn
      onBack={onBack}
      showBack
      title={`${t('demonstrations')} (${demonstrations.length})`}
    >
      {demonstrations.length === 0 ? (
        <EmptyState>
          {t('noDemonstrations')}
        </EmptyState>
      ) : (
        <RowList label={t('demonstrations')}>
          {demonstrations.map((demonstration) => {
            const { workflowTemplateId } = demonstration
            return (
              <Row
                key={demonstration.id}
                title={
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">
                      {t('routineSteps', { count: demonstration.stepCount })}

                    </span>
                    <Pill
                      height="control"
                      tone={demonstration.status === 'generalized' ? 'success' : 'warning'}
                    >
                      {demonstration.status === 'generalized' ? t('draftReady') : t(`demonstrationStatus.${demonstration.status}`, { defaultValue: demonstration.status })}
                    </Pill>
                  </span>
                }
                trailing={
                  workflowTemplateId ? (
                    <button
                      className="admin-button admin-button-secondary"
                      onClick={() => onReview(workflowTemplateId)}
                      type="button"
                    >
                      {t('reviewDraft')}
                    </button>
                  ) : demonstration.status === 'captured' && !demonstration.generalizationError ? (
                    <button
                      className="admin-button admin-button-primary"
                      disabled={generalizeDemonstration.isPending}
                      onClick={() => void generalizeDemonstration.mutate(demonstration.id)}
                      type="button"
                    >
                      {t('generaliseDraft')}
                    </button>
                  ) : null
                }
                subtitle={
                  formatRelativeTime(demonstration.capturedAt ?? demonstration.startedAt)
                  ?? formatTimestamp(demonstration.startedAt)
                }
              >
                {demonstration.generalizationError ? (
                  <FormError className="mt-1">{demonstration.generalizationError}</FormError>
                ) : null}
              </Row>
            )
          })}
        </RowList>
      )}
    </ColumnBrowserColumn>
  )
}
