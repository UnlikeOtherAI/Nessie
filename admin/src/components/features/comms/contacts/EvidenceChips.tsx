import { useTranslation } from 'react-i18next'

import { Pill } from '../../../primitives/Pill'
import { useAgentIdentityLookup } from '../../../../providers/AgentIdentityProvider'
import type { EvidenceChip } from './contact-presentation'

export const EvidenceChips = ({ chips }: { chips: EvidenceChip[] }) => {
  const { t } = useTranslation('commsCrm')
  const lookupAgent = useAgentIdentityLookup()
  return chips.map((chip) => (
    <Pill
      height="control"
      key={chip.kind}
      size="sm"
      title={chip.reason}
      tone={chip.kind === 'model_judgement' || chip.kind === 'agent' ? 'info' : 'muted'}
      uppercase={false}
    >
      {t(`suggestions.evidence.${chip.kind}`, {
        agent: chip.agentId ? lookupAgent(chip.agentId)?.name ?? t('suggestions.anAgent') : '',
      })}
    </Pill>
  ))
}
