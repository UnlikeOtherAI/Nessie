type BillingRecovery = { message: string; action?: string; href?: string }

/** Only a confirmed funding refusal offers funding recovery. Other faults have different owners. */
export const browserBillingRecovery = (
  code: string | undefined, t: (key: string) => string,
): BillingRecovery | null => {
  switch (code) {
    case 'CLOUD_BROWSER_INSUFFICIENT_CREDITS':
      return { message: t('resume.insufficientCredits'), action: t('resume.openBilling'), href: '/admin/billing' }
    case 'CLOUD_BROWSER_BUDGET_EXCEEDED':
      return { message: t('resume.budgetExceeded'), action: t('resume.openBilling'), href: '/admin/billing' }
    case 'CLOUD_BROWSER_BILLING_SETUP_REQUIRED':
      return { message: t('resume.billingSetupRequired') }
    case 'CLOUD_BROWSER_BILLING_ACCESS_REQUIRED':
      return { message: t('resume.billingAccessRequired') }
    case 'CLOUD_BROWSER_BILLING_UNAVAILABLE':
      return { message: t('resume.billingUnavailable'), action: t('resume.tryAgain') }
    default:
      return null
  }
}
