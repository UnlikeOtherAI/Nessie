import { useCallback, useState } from 'react'

import { useNavigationStyleSetting } from '../../../../facades/auth/hooks'
import { getCookie, setCookie } from '../../../../lib/storage'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import {
  FINDER_VIEW_COOKIE,
  resolveFinderDefaultView,
  type FinderView,
} from './finder-view'

/**
 * What the Finder remembers about its view: where it opens, and what a choice
 * on its view strip writes. Both halves are here so they cannot drift apart.
 */

/**
 * The view the Finder opens in when the address names none
 * (`resolveFinderDefaultView`), read once per mount of whatever calls this —
 * the knowledge workspace, which hands it to the Finder and the document
 * beside it.
 *
 * Once, because it is the fallback `useTabParam` deletes a `?view=` equal to:
 * the view strip writes the navigation style when a view is chosen, and a
 * fallback that moved with it would rewrite the address under the reader's
 * hand. One caller, because two would each freeze their own answer at their
 * own mount, and could then disagree about which view a document opened in.
 */
export const useFinderDefaultView = (): FinderView => {
  const { me } = useAuthSession()
  const [view] = useState(() => resolveFinderDefaultView({
    chosen: me?.user.preferences?.navigationStyle,
    stored: getCookie(FINDER_VIEW_COOKIE),
  }))
  return view
}

/**
 * Remembers a view the reader chose on the strip. The strip and the navigation
 * style are one choice — Tree here is Tree in Appearance, Columns or List is
 * Classic — so the next screen opens where this one was left. The cookie keeps
 * which classic view, and Tree does not overwrite it.
 */
export const useRememberFinderView = (): ((view: FinderView) => void) => {
  const { setStyle } = useNavigationStyleSetting()
  return useCallback((view: FinderView) => {
    if (view !== 'tree') setCookie(FINDER_VIEW_COOKIE, view)
    setStyle(view === 'tree' ? 'tree' : 'classic')
  }, [setStyle])
}
