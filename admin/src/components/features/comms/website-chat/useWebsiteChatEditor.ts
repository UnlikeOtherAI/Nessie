import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import {
  WebsiteChatWidgetSchema,
  type WebsiteChatAnswerSource,
  type WebsiteChatAppearance,
  type WebsiteChatIntake,
  type WebsiteChatLimits,
  type WebsiteChatWidget,
  type WebsiteChatWidgetPatch,
} from '@nessie/schemas'

import { useAutosave } from '../../../../hooks/useAutosave'
import { usePatchWebsiteChat } from '../../../../facades/comms/website-chat'

/*
 * The page's one writer (docs/standards/design-system.md → "Settings save
 * as they change"). Controls change a draft at once and queue a patch; the
 * patch queue merges patches that are waiting, so the keys are flat
 * (`appearance.accent`) rather than nested, or a second change to the same
 * section would erase the first while a request was in flight. Each request
 * carries the revision the draft is based on; a stale one hands back the
 * live widget, which the draft adopts and the page says so.
 */

export type WebsiteChatSection = 'appearance' | 'intake' | 'limits'

type SectionValue<S extends WebsiteChatSection> =
  S extends 'appearance' ? WebsiteChatAppearance : S extends 'intake' ? WebsiteChatIntake : WebsiteChatLimits

type FlatPatch = Record<string, unknown>

const NESTED: readonly WebsiteChatSection[] = ['appearance', 'intake', 'limits']

/** `{ 'appearance.accent': x, answerSources: [...] }` → the wire's nested patch. */
export const nestWebsiteChatPatch = (flat: FlatPatch): Omit<WebsiteChatWidgetPatch, 'revision'> => {
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(flat)) {
    const dot = key.indexOf('.')
    if (dot === -1) {
      patch[key] = value
      continue
    }
    const section = key.slice(0, dot)
    const field = key.slice(dot + 1)
    const holder = (patch[section] ??= {}) as Record<string, unknown>
    holder[field] = value
  }
  return patch as Omit<WebsiteChatWidgetPatch, 'revision'>
}

/** The draft with every change not yet acknowledged laid back over a fresh record. */
const overlay = (widget: WebsiteChatWidget, pending: FlatPatch): WebsiteChatWidget => {
  let next = widget
  for (const [key, value] of Object.entries(pending)) {
    const dot = key.indexOf('.')
    if (dot === -1) {
      if (key === 'answerSources') continue
      if (key === 'label') next = { ...next, label: value as string }
      continue
    }
    const section = key.slice(0, dot) as WebsiteChatSection
    if (!NESTED.includes(section)) continue
    next = { ...next, [section]: { ...next[section], [key.slice(dot + 1)]: value } }
  }
  return next
}

export const useWebsiteChatEditor = (endpointId: string, server: WebsiteChatWidget) => {
  const patchWidget = usePatchWebsiteChat(endpointId)
  const [draft, setDraft] = useState<WebsiteChatWidget>(server)
  const [conflict, setConflict] = useState(false)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const serverRef = useRef(server)
  serverRef.current = server
  /** Flat keys changed here and not yet written, so a refetch cannot undo a keystroke. */
  const pending = useRef<FlatPatch>({})

  // Another person's change, or a refetch, arrives with a newer revision.
  useEffect(() => {
    if (server.revision > draftRef.current.revision) setDraft(overlay(server, pending.current))
  }, [server])

  const autosave = useAutosave<FlatPatch>(
    async (flat) => {
      const next = await patchWidget.mutateAsync({ revision: draftRef.current.revision, ...nestWebsiteChatPatch(flat) })
      // A key typed into again while this request ran holds a newer value, which the next request carries.
      for (const [key, value] of Object.entries(flat)) {
        if (pending.current[key] === value) delete pending.current[key]
      }
      setDraft(overlay(next, pending.current))
      setConflict(false)
    },
    (_flat, error) => {
      pending.current = {}
      if (error instanceof ApiClientError && error.code === 'REVISION_STALE') {
        const live = WebsiteChatWidgetSchema.safeParse((error.details as { widget?: unknown } | undefined)?.widget)
        if (live.success) {
          setDraft(live.data)
          setConflict(true)
          return
        }
      }
      setDraft(serverRef.current)
    },
  )

  const change = useCallback(<S extends WebsiteChatSection>(
    section: S,
    partial: Partial<SectionValue<S>>,
    timing: 'now' | 'rest' = 'now',
  ) => {
    setDraft((current) => ({ ...current, [section]: { ...current[section], ...partial } }))
    const flat: FlatPatch = Object.fromEntries(Object.entries(partial).map(([key, value]) => [`${section}.${key}`, value]))
    Object.assign(pending.current, flat)
    if (timing === 'now') autosave.save(flat)
    else autosave.saveAfterRest(flat)
  }, [autosave])

  const setAnswerSources = useCallback((sources: WebsiteChatAnswerSource[]) => {
    setDraft((current) => ({ ...current, answerSources: sources }))
    const flat: FlatPatch = { answerSources: sources.map((source) => ({ spaceId: source.spaceId })) }
    Object.assign(pending.current, flat)
    autosave.save(flat)
  }, [autosave])

  const rename = useCallback((label: string) => {
    setDraft((current) => ({ ...current, label }))
    pending.current['label'] = label
    autosave.save({ label })
  }, [autosave])

  return {
    change,
    conflict,
    draft,
    error: autosave.error,
    flush: autosave.flush,
    rename,
    retry: autosave.retry,
    setAnswerSources,
    state: autosave.state,
  }
}

export type WebsiteChatEditor = ReturnType<typeof useWebsiteChatEditor>
