import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useRedirect } from '../../../../navigation/redirect'
import { DesignCreateDialog, type DesignKind } from '../DesignCreateDialog'

type Asked = { kind: DesignKind; parentPageId: string | null; spaceId: string | null }

/** "New website" and "New wireframe", from the Finder's menus and from the Create menu (`NEW_WEBSITE_PATH`). */
export const useFinderDesigns = (spaceId: string | undefined, onCreated: (page: KnowledgePageRecord) => void) => {
  const { pathname, search } = useLocation()
  const redirect = useRedirect()
  const [asked, setAsked] = useState<Asked | null>(null)
  const fromAddress = new URLSearchParams(search).get('new') === 'website'
  // The address asks once: it is taken in here and then cleared, so neither
  // Back, a reload nor the page this makes opens the dialog again.
  const [taken, setTaken] = useState(false)
  if (fromAddress !== taken) {
    setTaken(fromAddress)
    if (fromAddress) setAsked({ kind: 'website', parentPageId: null, spaceId: null })
  }
  useEffect(() => {
    if (!fromAddress) return
    const rest = new URLSearchParams(search)
    rest.delete('new')
    redirect(`${pathname}${rest.size ? `?${rest}` : ''}`)
  }, [fromAddress, pathname, redirect, search])
  const open = (kind: DesignKind) => (parentPageId: string | null) =>
    setAsked({ kind, parentPageId, spaceId: spaceId ?? null })
  return {
    dialog: asked ? <DesignCreateDialog key={asked.kind} {...asked} onClose={() => setAsked(null)}
      onCreated={(page) => { setAsked(null); onCreated(page) }} /> : null,
    openWebsite: open('website'),
    openWireframe: open('wireframe'),
  }
}
