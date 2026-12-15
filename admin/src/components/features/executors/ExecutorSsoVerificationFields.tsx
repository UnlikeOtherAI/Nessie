import type { ExecutorSsoVerification } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { SignInCodeFields } from '../../shared/SignInCodeFields'

/** These fields collect a UOA challenge response; only the server verifies it.
 * The shared `SignInCodeFields`, in the executor's words.
 */
export const ExecutorSsoVerificationFields = (props: {
  verification: ExecutorSsoVerification | null
  twoFactorRequired: boolean
  pending: boolean
  onChange: (verification: ExecutorSsoVerification) => void
  onResend: () => void
  onConfirm?: () => void
}) => {
  const { t } = useTranslation('executors')
  return <SignInCodeFields {...props} copy={{
    authenticator: t('review.authenticatorCode'), code: t('review.emailCode'), describe: t('review.verifyDescription'),
    resend: t('review.resend'), sent: t('review.sentCode'),
  }} />
}
