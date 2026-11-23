import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Puck, useGetPuck, type Data, type Dictionary } from '@puckeditor/core'
import { NewsletterEmailDocumentSchema, type NewsletterEmailDocument } from '@nessie/schemas'
import { registerSiteAgentCapabilities } from '@nessie/site-agent-browser'
import '@puckeditor/core/no-external.css'
import { BuilderActionBar, ROOT_ZONE } from './BuilderActionBar'
import { createBuilderConfig, type BuilderWords } from './builder-config'
import { createNewsletterSiteAgentCapabilities } from './newsletter-site-agent'
import {
  NewsletterSurfacesProvider, newsletterEditing, newsletterSurfaceGeometry,
  useNewsletterSurfaces, visibleNewsletterBlocks, type NewsletterSurfaces,
} from './newsletter-surfaces'
import type { BuilderSaveState } from './useBuilderSave'
import { isCurrentTeamContent, readTeamContentContext } from '../../../../../lib/team-content-context'
import './builder.css'

const painted = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

const Capabilities = ({ canEdit, root, saveState, surfaces, words }: {
  canEdit: boolean; root: { current: HTMLDivElement | null }; saveState: BuilderSaveState
  surfaces: NewsletterSurfaces; words: BuilderWords
}) => {
  const getPuck = useGetPuck()
  const admittedTeam = useRef(readTeamContentContext()).current
  const writable = canEdit && saveState !== 'conflict'
  const latest = useRef({ canEdit, saveState, words })
  latest.current = { canEdit, saveState, words }
  useEffect(() => {
    const element = root.current
    if (!element) return
    let active = true
    const definitions = createNewsletterSiteAgentCapabilities({
      available: () => active && isCurrentTeamContent(admittedTeam) && element.isConnected && !!surfaces.page
        && newsletterSurfaceGeometry(surfaces.page, element) !== null,
      canEdit: () => latest.current.canEdit && latest.current.saveState !== 'conflict',
      editing: () => newsletterEditing(surfaces, element),
      read: () => NewsletterEmailDocumentSchema.parse(getPuck().appState.data),
      visible: () => visibleNewsletterBlocks(surfaces, element),
      selected: () => getPuck().selectedItem?.props.id ?? null,
      select: async (id) => {
        const itemSelector = id ? getPuck().getSelectorForId(id) : null
        if (id && !itemSelector) return false
        flushSync(() => getPuck().dispatch({ type: 'setUi', ui: { itemSelector } }))
        await painted()
        // As choosing it in the Outline does: the chosen block is brought into the preview, at once rather than
        // smoothly, so the inspection after it reads where it settled. Centred, as the frame's foot can sit below
        // the screen's; one taller than the preview starts at its top, filling it.
        const element = id ? surfaces.blocks.get(id) : null
        if (element) {
          const tall = element.getBoundingClientRect().height > element.ownerDocument.documentElement.clientHeight
          element.scrollIntoView({ behavior: 'instant', block: tall ? 'start' : 'center', inline: 'nearest' })
        }
        await painted()
        return true
      },
      duplicate: async (id) => {
        const at = getPuck().getSelectorForId(id)
        if (!at) return false
        // The action Puck's own Duplicate button dispatches; its copy goes after the block and is selected.
        flushSync(() => getPuck().dispatch({ type: 'duplicate', sourceIndex: at.index, sourceZone: at.zone ?? ROOT_ZONE }))
        await painted()
        return true
      },
      permitted: (action, block) => getPuck().getPermissions(block
        ? action === 'insert' ? { type: block.type } : { item: block } : { root: true })[action],
      apply: async (document) => {
        flushSync(() => getPuck().dispatch({ type: 'setData', data: document as Data }))
        await painted()
      },
      placeholders: words.placeholders,
      saveState: () => latest.current.saveState,
    })
    const unregister = registerSiteAgentCapabilities(element,
      definitions.filter((definition) => writable || definition.annotations?.readOnlyHint))
    return () => { active = false; unregister() }
  }, [admittedTeam, getPuck, root, surfaces, words.placeholders, writable])
  return null
}

/** The single Puck document owner shared by the campaign builder and its headless fixture. */
export const NewsletterEditor = ({ canEdit, children, content, dictionary, onChange, saveState, words }: {
  canEdit: boolean
  children: ReactNode
  content: NewsletterEmailDocument
  dictionary?: Partial<Dictionary>
  onChange: (next: NewsletterEmailDocument) => void
  saveState: BuilderSaveState
  words: BuilderWords
}) => {
  const initial = useRef(content as Data)
  const lastSeen = useRef(JSON.stringify(NewsletterEmailDocumentSchema.parse(content)))
  const root = useRef<HTMLDivElement>(null)
  const surfaces = useNewsletterSurfaces()
  const config = useMemo(() => createBuilderConfig(words), [words])
  const writable = canEdit && saveState !== 'conflict'
  return <NewsletterSurfacesProvider value={surfaces}>
    <div className="nl-builder" ref={root}>
      <Puck config={config} data={initial.current} dictionary={dictionary}
        iframe={{ enabled: true, syncHostStyles: false }} overrides={{ actionBar: BuilderActionBar }}
        permissions={{ edit: writable, drag: writable, delete: writable, duplicate: writable, insert: writable }}
        onChange={(data) => {
          const parsed = NewsletterEmailDocumentSchema.safeParse(data)
          if (!parsed.success) return
          const seen = JSON.stringify(parsed.data)
          if (seen === lastSeen.current) return
          lastSeen.current = seen
          onChange(parsed.data)
        }}>
        <Capabilities canEdit={canEdit} root={root} saveState={saveState} surfaces={surfaces} words={words} />
        {children}
      </Puck>
    </div>
  </NewsletterSurfacesProvider>
}
