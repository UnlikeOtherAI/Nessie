// Choose a local language after hydration. Explicit language URLs and manual
// choices remain usable; an inferred language never becomes a saved preference.
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

import { chosenLocale } from './choice'
import { useCanonicalPath, useLocale } from './locale-context'
import { DEFAULT_LOCALE } from './locales'
import { samePageIn } from './paths'
import { suggestLocale } from './suggest'
import { visitorRegion } from './visitor-region'
import { useSiteLocales } from '../site-context'

export const LanguageRedirect = ({ apiOrigin }: { apiOrigin: string }) => {
  const current = useLocale()
  const canonical = useCanonicalPath()
  const offered = useSiteLocales()
  const { hash, search } = useLocation()

  useEffect(() => {
    // A language prefix is an explicit destination; unknown pages stay 404s.
    if (current.code !== DEFAULT_LOCALE || canonical === null) return undefined
    let live = true
    void (async () => {
      let target = chosenLocale()
      if (!target) {
        const { country } = await visitorRegion(apiOrigin)
        const languages = navigator.languages?.length ? navigator.languages : [navigator.language]
        // The visitor may have made a choice while the country lookup ran.
        target = chosenLocale() ?? suggestLocale(country, languages)
      }
      // A site published in fewer languages keeps a reader where they are.
      if (live && target && target !== current.code && offered.some((locale) => locale.code === target)) {
        window.location.replace(samePageIn(canonical, hash, target, search))
      }
    })()
    return () => { live = false }
  }, [apiOrigin, canonical, current.code, hash, offered, search])

  return null
}
