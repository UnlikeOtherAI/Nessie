import { useEffect, useReducer, useRef } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { claimError } from '../../../lib/claimed-errors'
import { useKnowledgePageLookup } from '../../../facades/knowledge/hooks'
import { useConsumedIntents } from '../../../navigation/intent'
import { useKnowledge } from './KnowledgeProvider'

// The document deep link: `?spaceId=&pageId=` (or `?pageId=` alone) opens
// that document in whichever knowledge surface is mounted — the Knowledge
// section or a project's Docs tab. The registry declares both names as
// consumed on every knowledge row (docs/navigation/overview.md §8), so the one intent
// hook captures them and strips them; navigating away and back never
// re-triggers the jump. One implementation, because a second would drift.
//
// A caller that does not know the owning space (a DeepWater run's
// `knowledgePageId`) links with `?pageId=` alone; the space is resolved from
// the page record first.
const PAGE_INTENTS = ['spaceId', 'pageId'] as const

export const useKnowledgePageDeepLink = (showFailure = false) => {
  const [attempt, retry] = useReducer((value: number) => value + 1, 0)
  const { openPageDeepLink } = useKnowledge()
  const pageLookup = useKnowledgePageLookup()
  const { pending, serial, values } = useConsumedIntents(PAGE_INTENTS)
  const { pageId, spaceId } = values

  // The link is the trigger, so the effect keys on the link alone —
  // `serial`/`pageId`/`spaceId` — and reads the openers through a ref. Both of
  // them change identity as the jump lands (the provider re-renders, and
  // useMutation returns a new object every render), so depending on either
  // would re-fire the jump and, in the pageId-only branch, re-POST the lookup
  // without bound. `serial` still makes the same document linked twice open
  // twice, which is the one repeat that is wanted.
  const openers = useRef({ openPageDeepLink, pageLookup, showFailure })
  openers.current = { openPageDeepLink, pageLookup, showFailure }

  useEffect(() => {
    // A canonical item address must follow the shared deferred strip; otherwise
    // its old directory pathname can replace the newly opened document.
    if (!pageId || pending) return undefined
    const { openPageDeepLink: open, pageLookup: lookup } = openers.current
    if (spaceId) {
      open({ pageId, spaceId, replace: true })
      return undefined
    }
    // Cancellation is scoped to unmount and to the next arrival only; the
    // captured values are stable through the strip, so nothing here re-runs
    // and cancels the in-flight lookup before it resolves.
    let cancelled = false
    void lookup
      .mutateAsync(pageId)
      .then((page) => {
        if (cancelled || page.id !== pageId) return
        openers.current.openPageDeepLink({ pageId: page.id, spaceId: page.spaceId, replace: true })
      })
      .catch((error: unknown) => {
        if (cancelled || openers.current.showFailure) claimError(error)
      })
    return () => {
      cancelled = true
    }
  }, [attempt, pageId, pending, serial, spaceId])

  if (!showFailure || pending || !pageId || spaceId || pageLookup.variables !== pageId || !pageLookup.isError) {
    return null
  }
  const error = pageLookup.error
  const missing = error instanceof ApiClientError && [403, 404, 410].includes(error.status ?? 0)
  return { missing, retry }
}
