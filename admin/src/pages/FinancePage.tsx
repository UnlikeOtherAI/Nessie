import { useParams } from 'react-router-dom'
import { FinanceMockScreen } from '../components/features/finance/FinanceMockScreen'

export const FinancePage = () => {
  const { screen } = useParams<{ screen: string }>()
  return <FinanceMockScreen key={screen ?? 'overview'} screenId={screen ?? 'overview'} />
}
