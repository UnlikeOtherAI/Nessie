import { useTranslation } from 'react-i18next'
import type { AgentDocumentsResponse } from '@nessie/schemas'
import { useRestoreAgentCoreDocument } from '../../../../facades/agents/mutations'
import { Notice } from '../../../primitives/Notice'
import { Section } from '../../../shared/PageBody'

type RestoreState = Extract<NonNullable<AgentDocumentsResponse['core']>, { state: 'restore_required' }>

/**
 * Stands where the instructions would be while a required file is archived.
 * Only an explicit human action restores a retained archived instruction file.
 */
export const AgentCoreRestore = ({ agentId, core }: { agentId: string; core: RestoreState }) => {
  const { t } = useTranslation('agentPage')
  const restore = useRestoreAgentCoreDocument(agentId)
  return (
    <Section title={t('instructions.restoreTitle')} description={t('instructions.restoreDescription')}>
      {core.files.map(file => (
        <div className="flex flex-wrap items-center justify-between gap-3 py-3" key={file.pageId}>
          <span className="font-medium">{file.filename}</span>
          {core.canRestore ? (
            <button className="admin-button admin-button-secondary" disabled={restore.isPending}
              onClick={() => restore.mutate({ role: file.role, pageId: file.pageId,
                expectedPublishedVersionId: file.versionId })} type="button">
              {restore.isPending ? t('instructions.restoring') : t('instructions.restoreFile')}
            </button>
          ) : <p className="text-sm text-[color:var(--tx2)]">{t('instructions.restoreOwner')}</p>}
        </div>
      ))}
      {restore.isError ? <Notice role="alert" tone="danger">{t('instructions.restoreFailed')}</Notice> : null}
    </Section>
  )
}
