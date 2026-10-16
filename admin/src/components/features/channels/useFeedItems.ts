import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import { buildFeedItems, feedDayKey } from './channel-feed'

/** Composer edits do not change the feed. Locale and a new local day do. */
export const useFeedItems = (messages: ThreadMessageRecord[]) => {
  const { i18n } = useTranslation('channels')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const [day, setDay] = useState(() => feedDayKey(new Date()))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const updateDay = () => {
      clearTimeout(timer)
      const now = new Date()
      setDay(feedDayKey(now))
      const midnight = new Date(now)
      midnight.setHours(24, 0, 0, 0)
      timer = setTimeout(updateDay, midnight.getTime() - now.getTime())
    }
    updateDay()
    // A sleeping/backgrounded WebView may resume after its timer was paused.
    window.addEventListener('focus', updateDay)
    document.addEventListener('visibilitychange', updateDay)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', updateDay)
      document.removeEventListener('visibilitychange', updateDay)
    }
  }, [])
  return useMemo(() => buildFeedItems(messages, locale, new Date(`${day}T12:00:00`)), [day, locale, messages])
}
