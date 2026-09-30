import type { PushPayload } from '@nessie/push'
import { UiLanguageSchema, type UiLanguage, type UserPreferences } from '@nessie/schemas'
import type { PushRecipientSettings } from './push-recipient-admission.js'

export type PushPayloadSource = {
  payload: PushPayload
  payloadForLocale?: (locale: UiLanguage) => PushPayload
  payloadForPreferences?: (preferences: UserPreferences, locale: UiLanguage) => PushPayload
}

/** Render immediately before the provider attempt, from the settings just admitted. */
export const renderPushPayload = (
  source: PushPayloadSource,
  settings: PushRecipientSettings,
): PushPayload => {
  if (settings.kind === 'call_cancellation') {
    if (source.payloadForLocale || source.payloadForPreferences) {
      throw new Error('Call cancellation cannot read a human settings projection.')
    }
    return source.payload
  }
  const parsed = UiLanguageSchema.safeParse(settings.preferences.language)
  const locale = parsed.success ? parsed.data : 'en-GB'
  return source.payloadForPreferences?.(settings.preferences, locale)
    ?? source.payloadForLocale?.(locale)
    ?? source.payload
}
