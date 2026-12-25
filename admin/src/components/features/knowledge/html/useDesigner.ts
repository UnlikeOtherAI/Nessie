import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignTarget } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { LiveDraft } from '../../../../facades/knowledge/live-draft'
import type { CollaborationPresence } from '../../../shared/presence/useCollaborationPresence'
import type { DesignStudio } from '../DesignConversation'
import type { HtmlPointingState } from './HtmlPointing'
import { useDesignChat } from './useDesignChat'
import { useDesignSubject } from './useDesignSubject'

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
    if (window.matchMedia('(pointer: fine)').matches) {
      requestAnimationFrame(() => chatPane.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus())
    }
  }
  // The chat knows when the designer is answering. With the chat put away, its presence in the page says so.
  const [answering, setAnswering] = useState(false)
  const progress = t(`htmlWorkbench.live.${draft ? draft.saved ? 'finishing' : 'writingPage' : 'thinking'}`)
  const studio = useMemo((): DesignStudio => ({ blank, kind, onWorking: setAnswering, path, progress, subject }),
    [blank, kind, path, progress, subject])
  const pointing: HtmlPointingState | undefined = available ? { onEnd, onPick, picking, target: subject.target } : undefined
  return {
    chat, chatPane, pointing, setPicking, studio,
    /** The designer is on this document's next change, whether or not any of it can be seen yet. */
    working: answering || presence.participants.some((participant) => participant.isAgent),
  }
}
