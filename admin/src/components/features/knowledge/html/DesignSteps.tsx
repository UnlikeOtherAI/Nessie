import { useTranslation } from 'react-i18next'
import type { PageStep } from '@nessie/schemas'
import { useRestoreKnowledgeVersion, type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useKnowledgePageSteps } from '../../../../facades/knowledge/package-hooks'
import { useToasts } from '../../../../providers/ToastProvider'
import { Icon } from '../../../primitives/icons'

/**
 * Undo and Redo for a designed page: one step is one change the designer
 * saved, or one sitting of a person's own editing. Both write the page again
 * as its newest version, so everybody in it sees the same page.
 */
export const DesignSteps = ({ busy, page, saved }: {
  /** Something is on its way into the page, and a step now would be taken from under it. */
  busy: boolean
  page: Pick<KnowledgePageRecord, 'id' | 'revision'>
  /** The saved state this viewer shows. */
  saved: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { pushToast } = useToasts()
  const steps = useKnowledgePageSteps(page.id, saved)
  const restore = useRestoreKnowledgeVersion()
  const still = busy || restore.isPending || steps.isPlaceholderData
  const go = (step: PageStep) => restore.mutate({
    changeComment: step.note ?? undefined, pageId: page.id, revision: page.revision, versionId: step.versionId,
  }, { onError: () => { pushToast({ body: '', title: t('htmlWorkbench.steps.failed') }); void steps.refetch() } })
  return <div className="html-workbench-steps">
    {(['undo', 'redo'] as const).map((way) => {
      const step = steps.data?.[way] ?? null
      const label = t(`htmlWorkbench.steps.${way}`)
      return <button aria-label={label} className="admin-button admin-button-secondary admin-button-compact"
        data-testid={`design-${way}`} disabled={!step || still} key={way} onClick={() => { if (step) go(step) }}
        title={step?.note ? t('htmlWorkbench.steps.named', { note: step.note, step: label }) : label} type="button">
        <Icon name={way} size="sm" />
      </button>
    })}
  </div>
}
