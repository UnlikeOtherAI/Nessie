import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignTarget } from '@nessie/schemas'
import { designAskedAt } from '../../../../facades/knowledge/design-hooks'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useDesignConversation } from '../../../../facades/knowledge/package-hooks'
import type { LiveDraft } from '../../../../facades/knowledge/live-draft'
import { useViewport } from '../../../../hooks/useViewport'
import type { CollaborationPresence } from '../../../shared/presence/useCollaborationPresence'
import type { DesignStudio } from '../DesignConversation'
import type { HtmlPointingState } from './HtmlPointing'
import { useDesignAnswer } from './useDesignAnswer'
import { useDesignChat } from './useDesignChat'
import { useDesignSubject } from './useDesignSubject'
import { useReportDesignChat } from './useReportDesignChat'

/** A page that was asked for with its brief shows its first sign of the designer well within this. */
const FIRST_SIGN_MS = 45_000

/**
 * The designer at work on one document: its chat, what the next message is
 * about, and whether an answer is on its way. A website's file and a wireframe
 * share it, so asking, pointing and watching work the same in both.
 */
export const useDesigner = ({ available, blank, draft, kind, page, pages, path, presence }: {
  /** The person may ask the designer to change this document. */
  available: boolean
  /** The saved document has nothing on it yet. */
  blank: boolean
  draft: LiveDraft | null
  kind: DesignStudio['kind']
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  path?: string
  presence: Pick<CollaborationPresence, 'participants'>
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { capabilities: { coarsePointer } } = useViewport()
  const chat = useDesignChat(available)
  const chatPane = useRef<HTMLElement>(null)
  // What the next message to the designer is about: a part of the page the person points at, and pictures.
  const subject = useDesignSubject(page, pages)
  const { setTarget } = subject
  const [picking, setPicking] = useState(false)
  const onEnd = useCallback(() => setPicking(false), [])
  const onPick = (target: DesignTarget, widen: (() => void) | null) => {
    setTarget(target, widen)
    setPicking(false)
    chat.show(true)
    // On a touch screen the keyboard would cover the page that was just pointed at.
    if (!coarsePointer) {
      requestAnimationFrame(() => chatPane.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus())
    }
  }
  // Where the chat covers the page, the page comes forward as soon as there is something to watch on it.
  const drawing = draft?.id
  const { beside, show } = chat
  useEffect(() => {
    if (!drawing || beside || chatPane.current?.querySelector('[role="textbox"]')?.textContent?.trim()) return
    show(false)
    // `show` is new on every render; only a new drawing brings the page forward.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawing, beside])
  // The chat knows when the designer is answering. With the chat put away, its presence in the page says so.
  const [answering, setAnswering] = useState(false)
  const progress = t(`htmlWorkbench.live.${draft ? draft.saved ? 'finishing' : 'writingPage' : 'thinking'}`)
  const studio = useMemo((): DesignStudio => ({ blank, kind, onWorking: setAnswering, path, progress, subject }),
    [blank, kind, path, progress, subject])
  const agentHere = presence.participants.some((participant) => participant.isAgent)
  // Between the brief that made the page and the designer's first sign, the page already knows somebody is on it.
  const [expected, setExpected] = useState(() => {
    const askedAt = designAskedAt(page.id)
    return askedAt !== null && Date.now() - askedAt < FIRST_SIGN_MS
  })
  useEffect(() => {
    if (!expected) return undefined
    if (agentHere || drawing) { setExpected(false); return undefined }
    const timer = setTimeout(() => setExpected(false), FIRST_SIGN_MS)
    return () => clearTimeout(timer)
  }, [agentHere, drawing, expected])
  const working = answering || agentHere || expected
  // An answer that came while the chat was put away waits in it.
  const mine = useRef(false)
  if (answering || expected) mine.current = true
  const [replied, setReplied] = useState(false)
  useEffect(() => {
    if (working || drawing || !mine.current) return
    mine.current = false
    setReplied(true)
  }, [working, drawing])
  if (replied && chat.shown) setReplied(false)
  const conversation = useDesignConversation(page.id, expected || replied).data
  // The answer is in view here only where it will be shown here: to whoever asked from this page.
  useReportDesignChat(conversation, !chat.shown && (replied || (working && mine.current)))
  const answer = useDesignAnswer(replied && !chat.shown ? conversation?.threadId : undefined, working)
  const pointing: HtmlPointingState | undefined = available
    ? { onEnd, onPick, picking, target: subject.target } : undefined
  return {
    chat, chatPane, pointing, setPicking, studio,
    /** An answer the person has not seen, and what to call once they have. */
    reply: answer === null ? undefined : { onSeen: () => setReplied(false), words: answer },
    /** The control over the page that shows and hides the chat, where there is one. */
    chatControl: available
      ? { onToggle: () => show(!chat.shown), replied: answer !== null, shown: chat.shown } : undefined,
    /** The designer is on this document's next change, whether or not any of it can be seen yet. */
    working,
  }
}
