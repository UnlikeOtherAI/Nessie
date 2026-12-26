// Old links to a section that now has a page of its own (`movedSections`).

import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import type { LocaleCode } from '../i18n/locales'
import { localizePath } from '../i18n/paths'
import { movedSections } from './moved-pages'

const decoded = (pathname: string) => {
  try {
    return decodeURI(pathname)
  } catch {
    return pathname
  }
}

/** Where a moved section now lives, in the same language; `null` for any other address. */
export const movedSectionTarget = (pathname: string, hash: string, locale: LocaleCode): string | null => {
  if (!hash) return null
  const path = decoded(pathname)
  const address = `${path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path}${hash}`
  const moved = movedSections.find(({ from }) => localizePath(from, locale) === address)
  return moved ? localizePath(moved.to, locale) : null
}

/** Forwards a reader who followed an old link, without leaving the old address in their history. */
export const ForwardMovedSection = ({ locale }: { locale: LocaleCode }) => {
  const { pathname, hash } = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    const target = movedSectionTarget(pathname, hash, locale)
    if (target) void navigate(target, { replace: true })
  }, [hash, locale, navigate, pathname])
  return null
}
