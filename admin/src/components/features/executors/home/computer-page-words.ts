import { useTranslation } from 'react-i18next'
import type { PillTone } from '../../../primitives/Pill'
import type { ComputerCondition, ComputerDetail, ComputerSession } from './computer-page-model'
import { useComputerWords } from './computer-presentation'

const CONDITION_TONES: Record<ComputerCondition, PillTone> = {
  disconnected: 'danger', error: 'danger', finishing: 'warning', unfinished: 'warning',
}

export const SESSION_TONES: Record<ComputerSession['status'], PillTone> = {
  done: 'muted', failed: 'danger', unknown: 'muted', waiting: 'warning', working: 'success',
}

/**
 * The computer's state in one pill: the three presence words the list uses,
 * or — when it is in a state those cannot carry, such as disconnected or a
 * connection never finished — that state's own words, so a disconnected
 * computer never reads as merely offline.
 */
export const useComputerStatus = (computer: Pick<ComputerDetail, 'condition' | 'presence'>) => {
  const { t } = useTranslation('computerPage')
  const words = useComputerWords()
  if (!computer.condition) return words.presence(computer.presence)
  return {
    label: t(`condition.${computer.condition}.label`),
    title: t(`condition.${computer.condition}.title`),
    tone: CONDITION_TONES[computer.condition],
  }
}
