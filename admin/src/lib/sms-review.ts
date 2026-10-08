/** UI review runs against the isolated mock API, never a provider account. */
export const smsReviewEnabled = import.meta.env?.DEV === true && import.meta.env.VITE_SMS_UI_REVIEW === '1'
