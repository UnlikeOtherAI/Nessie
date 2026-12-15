import { FinanceReadState } from '../FinanceReadState'

export const BankFeedback = ({ error, retry }: { error?: unknown; retry?: () => void }) => (
  <FinanceReadState error={error} retry={error ? retry : undefined} tone="notice" />
)
