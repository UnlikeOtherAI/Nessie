import { useTranslation } from 'react-i18next'
import type { NumberUse } from '../../../facades/sms/number-choice'
import { TabBar } from '../../primitives/TabBar'

export const NumberUseChoice = ({ use, uses, unconfirmed, onChoose }: {
  use?: NumberUse; uses: NumberUse[]; unconfirmed: boolean; onChoose: (use: NumberUse) => void
}) => {
  const { t } = useTranslation('sms')
  if (!use) return null
  if (uses.length === 1) return <p role="status">{t(use === 'voiceOnly' ? 'numbersSupportCalls'
    : use === 'voiceTextsOnly' ? (unconfirmed ? 'callsUnconfirmed' : 'numbersSupportTexts') : 'numbersSupportCallsAndTexts')}</p>
  return <TabBar role="radiogroup" menuLayer="modal" ariaLabel={t('numberUse')} value={use} onChange={onChoose}
    items={uses.map((value) => ({ value, label: t(unconfirmed && value === 'voiceTextsOnly' ? 'texts' : value) }))} />
}
