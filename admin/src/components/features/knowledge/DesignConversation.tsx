import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useDesignConversation } from '../../../facades/knowledge/package-hooks'
import { ComposerPolicyContext, type ComposerPolicy } from '../channels/composer-policy'
import { RunProgressContext } from '../channels/run-progress'
import { ChannelWorkspace } from '../channels/workspace/ChannelWorkspace'
import { QueryState } from '../../shared/QueryState'
import { DesignPictureButton } from './html/DesignPictureButton'
import { DesignStarters } from './html/DesignStarters'
import { DesignSubjectChips } from './html/DesignSubjectChips'
import type { DesignSubject } from './html/useDesignSubject'

/** The studio around the chat: what it shows of the design, and what the next message is about. */
export type DesignStudio = {
  /** The design has nothing on it yet. */
  blank: boolean
  /** A website's HTML file, or a wireframe package. */
  kind: 'html' | 'package'
  onWorking: (working: boolean) => void
  /** The page of a wireframe the person is looking at. An HTML file is one file and has none. */
  path?: string
  /** What the designer is doing, in a line, while it answers. */
  progress: string
  subject: DesignSubject
}

/**
 * A person's private conversation with the designer about one document: a
 * wireframe package, or an HTML file. What the designer saves is shared with
 * everyone who can open the document; the conversation is not.
 *
 * It stands inside the design's own screen, which already has the title, the
 * Back and the control that puts the chat away: it draws no header of its own.
 */
export const DesignConversation = ({ pageId, studio, onClose }: {
  pageId: string
  studio: DesignStudio
  onClose: () => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  const conversation = useDesignConversation(pageId)
  const { blank, kind, onWorking, path, progress, subject } = studio
  const composer = useMemo((): ComposerPolicy => ({
    holdSend: subject.pictures.some((picture) => picture.state === 'saving'),
    onSent: subject.clear, onWorking, open: true, plain: true,
    subject: subject.target || subject.pictures.length ? <DesignSubjectChips subject={subject} /> : undefined,
    // A wireframe says what a picture will be; it shows none.
    ...(kind === 'html' ? {
      takeFiles: subject.addPictures, tools: <DesignPictureButton onPictures={subject.addPictures} />,
    } : {}),
    workingPlaceholder: t('htmlWorkbench.agent.placeholderWorking'),
  }), [kind, onWorking, subject, t])
  const placeholder = subject.target ? 'placeholderTarget' : blank ? 'placeholderBlank' : 'placeholder'
  return <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col" data-testid="design-conversation">
    <ComposerPolicyContext.Provider value={composer}>
      <RunProgressContext.Provider value={progress}>
        <QueryState query={conversation} className="p-4" loadingVariant="feed"
          loadingLabel={t('wireframe.openingChat')} errorLabel={t('wireframe.chatError')}>
          {() => conversation.data ? <ChannelWorkspace onRouteBack={onClose} scope={{
            channel: conversation.data.channel, threadId: conversation.data.threadId,
            agentId: conversation.data.agentId,
            wireframeContext: { pageId, shareEdits: true, ...(kind === 'html' ? { kind } : { path }), ...subject.context },
            emptyState: (send: (text: string) => void) => <DesignStarters blank={blank} kind={kind} onSend={send} />,
            placeholder: t(`htmlWorkbench.agent.${placeholder}`),
            // An empty header, not none: with none the workspace draws its own, with a second title and Back.
            header: () => <></>,
          }} /> : null}
        </QueryState>
      </RunProgressContext.Provider>
    </ComposerPolicyContext.Provider>
  </div>
}
