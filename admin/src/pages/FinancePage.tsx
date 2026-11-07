import { useParams } from 'react-router-dom'
import { FinanceMockScreen } from '../components/features/finance/FinanceMockScreen'
import { useFinanceMock } from '../components/features/finance/mock-store'
import navigation from '../components/features/finance/data/navigation.json'

export const FinancePage = () => {
  const { screen } = useParams<{ screen: string }>()
  const { menuScreen } = useFinanceMock()
  const home = (navigation.destinations as Record<string, Record<string, string>>)[menuScreen]?.overview ?? 'overview'
  const screenId = screen ?? home
  return <FinanceMockScreen key={screenId} screenId={screenId} />
}
