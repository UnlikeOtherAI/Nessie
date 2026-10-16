import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import {
  WebsiteChatWidgetSchema,
  type WebsiteChatAnswerSource,
  type WebsiteChatAppearance,
  type WebsiteChatConsent,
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
 * (`appearance.accent`, `intake.consent.text`) rather than nested, or a
 * second change to the same section would erase the first while a request
 * was in flight. The revision a request carries is kept in a ref the send
 * itself advances, because the queue sends the next patch before React has
 * drawn the answer to the last one. A stale one hands back the live widget,
 * which the draft adopts and the page says so.
 */

export type WebsiteChatSection = 'appearance' | 'intake' | 'limits'

type SectionValue<S extends WebsiteChatSection> =
  S extends 'appearance' ? WebsiteChatAppearance : S extends 'intake' ? WebsiteChatIntake : WebsiteChatLimits

type FlatPatch = Record<string, unknown>

const NESTED: readonly WebsiteChatSection[] = ['appearance', 'intake', 'limits']

const isSection = (value: string): value is WebsiteChatSection => (NESTED as readonly string[]).includes(value)

/**
 * `{ 'appearance.accent': x, 'intake.consent.text': y, answerSources: [...] }`
 * → the wire's nested patch. A consent field rides on the whole consent
 * object the draft holds now, since the wire takes consent whole.
 */
export const nestWebsiteChatPatch = (
  flat: FlatPatch,
  base: Pick<WebsiteChatWidget, 'intake'>,
): Omit<WebsiteChatWidgetPatch, 'revision'> => {
  const patch: Record<string, unknown> = {}
  let consent: Record<string, unknown> | null = null
  for (const [key, value] of Object.entries(flat)) {
    const parts = key.split('.')
    if (parts.length === 1) {
      if (key === 'answerSources') {
        patch[key] = (value as WebsiteChatAnswerSource[]).map((source) => ({ spaceId: source.spaceId }))
      } else {
        patch[key] = value
      }
      continue
    }
    const [section, field, sub] = parts
    if (!section || !field) continue
    if (section === 'intake' && field === 'consent' && sub) {
      consent ??= { ...base.intake.consent }
      consent[sub] = value
      continue
    }
    const holder = (patch[section] ??= {}) as Record<string, unknown>
    holder[field] = value
  }
  if (consent) {
    const intake = (patch['intake'] ??= {}) as Record<string, unknown>
    intake['consent'] = consent
  }
  return patch as Omit<WebsiteChatWidgetPatch, 'revision'>
}

/** The draft with every change not yet acknowledged laid back over a fresh record. */
const overlay = (widget: WebsiteChatWidget, pending: FlatPatch): WebsiteChatWidget => {
  let next = widget
  for (const [key, value] of Object.entries(pending)) {
    const parts = key.split('.')
    if (parts.length === 1) {
      if (key === 'answerSources') next = { ...next, answerSources: value as WebsiteChatAnswerSource[] }
      if (key === 'label') next = { ...next, label: value as string }
      continue
    }
    const [section, field, sub] = parts
    if (!section || !field || !isSection(section)) continue
    if (section === 'intake' && field === 'consent' && sub) {
      next = { ...next, intake: { ...next.intake, consent: { ...next.intake.consent, [sub]: value } } }
      continue
    }
    next = { ...next, [section]: { ...next[section], [field]: value } }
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
  /** The revision the next request carries; advanced by every answer, not by a render. */
  const revision = useRef(server.revision)
  /** Flat keys changed here and not yet written, so a refetch cannot undo a keystroke. */
  const pending = useRef<FlatPatch>({})

  // Another person's change, or a refetch, arrives with a newer revision.
  useEffect(() => {
    if (server.revision > revision.current) {
      revision.current = server.revision
      setDraft(overlay(server, pending.current))
    }
  }, [server])

  const autosave = useAutosave<FlatPatch>(
    async (flat) => {
      const next = await patchWidget.mutateAsync({
        revision: revision.current,
        ...nestWebsiteChatPatch(flat, draftRef.current),
      })
      revision.current = next.revision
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
          revision.current = live.data.revision
          setDraft(live.data)
          setConflict(true)
          return
        }
      }
      revision.current = serverRef.current.revision
      setDraft(serverRef.current)
    },
  )

  const queue = useCallback((flat: FlatPatch, timing: 'now' | 'rest') => {
    Object.assign(pending.current, flat)
    if (timing === 'now') autosave.save(flat)
    else autosave.saveAfterRest(flat)
  }, [autosave])

  const change = useCallback(<S extends WebsiteChatSection>(
    section: S,
    partial: Partial<SectionValue<S>>,
    timing: 'now' | 'rest' = 'now',
  ) => {
    setDraft((current) => ({ ...current, [section]: { ...current[section], ...partial } }))
    queue(Object.fromEntries(Object.entries(partial).map(([key, value]) => [`${section}.${key}`, value])), timing)
  }, [queue])

  /** A consent field on its own, so a switch and a typed sentence never overwrite each other. */
  const changeConsent = useCallback((partial: Partial<WebsiteChatConsent>, timing: 'now' | 'rest' = 'now') => {
    setDraft((current) => ({
      ...current,
      intake: { ...current.intake, consent: { ...current.intake.consent, ...partial } },
    }))
    queue(Object.fromEntries(Object.entries(partial).map(([key, value]) => [`intake.consent.${key}`, value])), timing)
  }, [queue])

  const setAnswerSources = useCallback((sources: WebsiteChatAnswerSource[]) => {
    setDraft((current) => ({ ...current, answerSources: sources }))
    queue({ answerSources: sources }, 'now')
  }, [queue])

  const rename = useCallback((label: string) => {
    setDraft((current) => ({ ...current, label }))
    queue({ label }, 'now')
  }, [queue])

  return {
    change,
    changeConsent,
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
