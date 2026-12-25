import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { TOOL_FEEDBACK_PATH as PATH, useFeedbackReports } from '../../components/features/tool-feedback/useFeedbackReports'
import { ToolFeedbackDetailView, ToolFeedbackView, feedbackWordKeys,
  type FeedbackWords } from '../../components/features/tool-feedback/ToolFeedbackView'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

/** Installation operations: generic procedure reports, accessible only to actual superusers. */
export const ToolFeedbackPage = () => {
  const { t } = useTranslation('toolFeedback')
  const words = Object.fromEntries(feedbackWordKeys.map((key) => [key, t(key)])) as FeedbackWords
  const permitted = useIsSuperAdmin()
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const { reportId } = useParams<{ reportId: string }>()
  const { filters, change, list, detail, query, location } = useFeedbackReports(reportId)
  if (reportId) return <ToolFeedbackDetailView words={words} report={permitted ? detail.data : undefined}
    permitted={permitted} loading={detail.isPending} error={detail.isError}
    onBack={() => {
      if (navigation) navigation.performBack()
      else void navigate(`${PATH}${location.search}`)
    }}
    onGroup={() => { void navigate(`${PATH}?similarTo=${encodeURIComponent(reportId)}&sort=similarity`) }} />
  return <ToolFeedbackView words={words} permitted={permitted} filters={filters} onChange={change}
    reports={permitted ? list.data?.reports ?? [] : []} total={permitted ? list.data?.total ?? 0 : 0}
    loading={list.isPending} error={list.isError || Boolean(query.similarTo && detail.isError)}
    semanticAvailable={list.data?.semanticAvailable}
    groupTitle={query.similarTo ? detail.data?.title ?? words.loading : undefined}
    onClearGroup={() => { void navigate(PATH, { replace: true, state: location.state }) }}
    onOpen={(report) => { void navigate(`${PATH}/${encodeURIComponent(report.id)}${location.search}`) }} />
}
