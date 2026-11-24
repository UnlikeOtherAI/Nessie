import type { CommsContactEvidence } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { EvidenceChips } from './EvidenceChips'
import { evidenceChips } from './contact-presentation'

/**
 * Why two contacts are shown as one person, under the review dialog's title:
 * the evidence chips in ranking order and, for a judged pair, what the model
 * saw fit to say and which model said it — so a person reads the reason
 * before trusting it (surfaces.md §5).
 */
export const EvidenceSummary = ({ evidence }: { evidence: CommsContactEvidence[] }) => {
  const { t } = useTranslation('commsCrm')
  const chips = evidenceChips(evidence)
  const judged = chips.find((chip) => chip.kind === 'model_judgement')
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap gap-1">
        <EvidenceChips chips={chips} />
      </div>
      {judged?.reason ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('suggestions.why', { reason: judged.reason })}
          {judged.model ? (
            <span className="ml-2 text-xs text-[color:var(--tx3)]">{t('suggestions.judgedBy', { model: judged.model })}</span>
          ) : null}
        </p>
      ) : null}
    </div>
  )
}
