import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFeedback } from '../facades/feedback/hooks'
import { FeedbackComposer } from './feedback/FeedbackComposer'
import { FeedbackList } from './feedback/FeedbackList'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { SettingsPanel } from '../components/shared/SettingsPanel'
import { useShakeFeedback } from '../providers/ShakeFeedbackContext'

export const FeedbackPage = () => {
  const { t } = useTranslation('feedback')
  const feedback = useFeedback()
  const { screenshot } = useShakeFeedback()
  const [composing, setComposing] = useState(false)
  useEffect(() => { if (screenshot) setComposing(true) }, [screenshot])
  return (
    <SettingsPanel actions={[{
      id: 'submit-feedback', icon: 'plus', label: t('compose.heading'), primary: true,
      priority: 100, onSelect: () => setComposing(true),
    }]} footer={<PaginationFooter {...feedback} />} title={t('title')}>
      <FeedbackList list={feedback} />
      <FeedbackComposer open={composing} onClose={() => setComposing(false)} onSubmitted={() => {
        feedback.onPageChange(0)
        setComposing(false)
      }} />
    </SettingsPanel>
  )
}
