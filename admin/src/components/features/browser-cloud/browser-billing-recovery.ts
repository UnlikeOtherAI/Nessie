type BillingRecovery = { message: string; action?: string; href?: string }

/** Only a confirmed funding refusal offers funding recovery. Other faults have different owners. */
export const browserBillingRecovery = (
  code: string | undefined, t: (key: string) => string, status?: number,
): BillingRecovery | null => {
  switch (code) {
    case 'CLOUD_BROWSER_INSUFFICIENT_CREDITS':
      return { message: t('resume.insufficientCredits'), action: t('resume.openBilling'), href: '/admin/billing' }
    case 'CLOUD_BROWSER_BUDGET_EXCEEDED':
      return { message: t('resume.budgetExceeded'), action: t('resume.openBilling'), href: '/admin/billing' }
    case 'BILLING_ACCESS_REQUIRED':
    case 'CLOUD_BROWSER_BILLING_PAYMENT_REQUIRED':
      if (code === 'BILLING_ACCESS_REQUIRED' && status !== 402) return null
      return { message: t('resume.billingPaymentRequired'), action: t('resume.openBilling'), href: '/admin/billing' }
    case 'CLOUD_BROWSER_BILLING_SETUP_REQUIRED':
      return { message: t('resume.billingSetupRequired') }
    case 'CLOUD_BROWSER_BILLING_ACCESS_REQUIRED':
      return { message: t('resume.billingAccessRequired') }
    case 'BILLING_ACCESS_UNAVAILABLE':
    case 'CLOUD_BROWSER_BILLING_UNAVAILABLE':
      if (code === 'BILLING_ACCESS_UNAVAILABLE' && status !== 503) return null
      return { message: t('resume.billingUnavailable'), action: t('resume.tryAgain') }
    default:
      return null
  }
}
