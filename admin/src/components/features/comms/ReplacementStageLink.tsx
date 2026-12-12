import { useTranslation } from 'react-i18next'
import { useSalesLifecycleSettings } from '../../../facades/comms/outbox'
import { salesStageText } from '../../../facades/comms/sales-stage-text'

/** A saved queue link can outlive a stage that its team administrator retired. */
export const ReplacementStageLink = ({ stageKey, open }: { stageKey: string; open: (key: string) => void }) => {
  const { t } = useTranslation('commsOutbox')
  const { query } = useSalesLifecycleSettings()
  const rules = query.isSuccess ? query.data : undefined
  const replacement = rules?.retired?.[stageKey]
  const stage = replacement && rules?.stages.find(candidate => candidate.key === replacement)
  return stage ? <button type="button" className="mx-1 text-[color:var(--lnk)] underline"
    onClick={() => open(stage.key)}>{salesStageText(t, stage, 'label')}</button> : null
}
