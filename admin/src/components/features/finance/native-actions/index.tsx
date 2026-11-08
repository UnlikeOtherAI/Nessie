import { NativeActionReview, type NativeActionProps } from './NativeActionReview'
export type { NativeActionProps } from './NativeActionReview'
export type { FinanceNativeActionGateway } from '../../../../facades/finance-native-actions/contracts'
export const FinanceNativeIssueAction = ({ draftId, ...props }: Omit<NativeActionProps, 'targetId'> & { draftId: string }) =>
  <NativeActionReview {...props} targetId={draftId} kind="invoice" />
export const FinanceNativeCreditAction = ({ invoiceId, ...props }: Omit<NativeActionProps, 'targetId'> & { invoiceId: string }) =>
  <NativeActionReview {...props} targetId={invoiceId} kind="credit" />
