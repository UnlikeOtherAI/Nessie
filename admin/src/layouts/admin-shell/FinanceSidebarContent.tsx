import { useLocation } from 'react-router-dom'
import { useFinanceMock } from '../../components/features/finance/mock-store'
import { FinanceMenu } from '../../components/features/finance/FinanceMenu'

export const FinanceSidebarContent = () => {
  const { pathname } = useLocation()
  const snapshot = useFinanceMock()
  const screen = pathname.split('/')[2] ?? snapshot.menuScreen
  return <FinanceMenu screen={screen} menuScreen={snapshot.menuScreen} />
}
