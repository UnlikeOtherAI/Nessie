import './comms.css'
import type { CommsLifecycleStage } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { LifecycleStageMark } from '../../shared/LifecycleStageMark'
import { lifecycleStageTone } from '../../../facades/comms/lifecycle-stage'
import { salesStageText } from '../../../facades/comms/sales-stage-text'

export const LifecycleStagePill = ({ stage }: { stage: CommsLifecycleStage }) => {
  const { t } = useTranslation('comms')
  const { t: sales } = useTranslation('commsOutbox')
  const label = stage.mark ? salesStageText(sales, stage, 'label') : stage.label
  return (
    <span className="comms-stage-pill inline-flex min-w-0 max-w-[55%] shrink-0 items-center gap-1"
      data-stage-tone={lifecycleStageTone(stage.key)}
      style={stage.color ? { color: stage.color, backgroundColor: `color-mix(in srgb, ${stage.color} 14%, transparent)` } : undefined}
      title={t('queue.stageTitle', { stage: label })}>
      <LifecycleStageMark stage={stage} size={14} /><span className="truncate">{label}</span>
    </span>
  )
}
