import { useState } from 'react'
import {
  DISMISSED_NOTICES_SETTING_KEY, MEMBER_GUIDANCE_NOTICE, parseDismissedNotices, withDismissedNotice,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useGuidanceForYouIn } from '../../facades/supervision/hooks'
import { settingFor, useScopedSettings, useWriteScopedSetting } from '../../facades/settings/hooks'

const KEYS = [DISMISSED_NOTICES_SETTING_KEY] as const

/**
 * "Your parents have set some rules for helpers.", once: for a member who has
 * guidance the team's admins wrote for them, as the conversation notice learns
 * it (`guidanceForYou`, in their chats with helpers), and only that it exists,
 * never what it says. Dismissing it is remembered with the person
 * (`person.dismissedNotices`, their own setting), so it stays gone on every
 * device. While either read is on its way, or failed, it is simply not shown.
 */
export const RulesNotice = ({ channelIds }: { channelIds: readonly string[] }) => {
  const { t } = useTranslation('family-home')
  const guidance = useGuidanceForYouIn(channelIds)
  const settings = useScopedSettings('user', KEYS)
  const write = useWriteScopedSetting()
  const [hidden, setHidden] = useState(false)
  const dismissed = parseDismissedNotices(settingFor(settings.data, DISMISSED_NOTICES_SETTING_KEY)?.value)
  const gone = dismissed.notices.includes(MEMBER_GUIDANCE_NOTICE)
  if (hidden || !guidance.guidance || !settings.isSuccess || gone) return null

  const dismiss = () => {
    setHidden(true)
    write.mutate(
      {
        key: DISMISSED_NOTICES_SETTING_KEY, locked: false, scope: 'user',
        value: withDismissedNotice(dismissed, MEMBER_GUIDANCE_NOTICE),
      },
      // Not remembered: the line comes back, so the person can dismiss it again.
      { onError: () => setHidden(false) },
    )
  }
  return (
    <div className="fhome-notice" data-testid="fhome-rules" role="status">
      <p>{t('rules.line')}</p>
      <button className="fhome-card-link" data-testid="fhome-rules-dismiss" onClick={dismiss} type="button">
        {t('rules.dismiss')}
      </button>
    </div>
  )
}
