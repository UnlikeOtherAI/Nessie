import { useEffect, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { NessieButton, NessieErrorState, NessieNotice, NessieSpinner } from '@nessie/mobile-ui'
import type { ConversationPalette } from './ConversationMedia'
import { isChatId, record, string, type ChatRecord } from './conversation-model'
import { definitiveChatRefusal } from './chat-http-error'
import type { ChatSession } from './session'
import { chatText } from './strings'

const reasons: Record<string, string> = {
  work_ended: 'This ticket’s work has ended, so a message here wakes nobody. Move the ticket into a start-work column to start it again.',
  not_followed: 'This ticket’s trigger does not read messages in its work thread, so a message here wakes nobody. Comment on the ticket instead.',
  trigger_disabled: 'This ticket’s trigger is off, so a message here wakes nobody.',
  config_invalid: 'This ticket’s trigger no longer matches its board, so a message here wakes nobody.',
}

type Gate = { kind: 'pending' | 'failed' | 'unavailable' } | { kind: 'ready'; work: ChatRecord | null }

/** A room member may read the work thread without being allowed to edit its board. */
export function ThreadAccess({ api, channelId, threadId, palette, focused, children }: {
  api: ChatSession; channelId: string; threadId: string; palette: ConversationPalette; focused: boolean
  children: (work: ChatRecord | null) => ReactNode
}) {
  const [gate, setGate] = useState<Gate>({ kind: 'pending' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!focused || !threadId) return
    let current = true
    const path = '/api/v1/tasks/threads/' + encodeURIComponent(threadId) + '/ticket-work'
    void api.get(path + '?channelId=' + encodeURIComponent(channelId)).then(value => {
      if (!current) return
      const work = value === null ? null : record(value)
      if (work && (!isChatId(work.projectId) || !string(work.taskId) || typeof work.viewerCanPost !== 'boolean')) {
        setGate({ kind: 'failed' })
      } else setGate({ kind: 'ready', work })
    }, error => {
      if (current) setGate({ kind: definitiveChatRefusal(error) ? 'unavailable' : 'failed' })
    })
    return () => { current = false }
  }, [api, attempt, channelId, focused, threadId])
  if (!threadId) return children(null)
  if (gate.kind === 'pending') return <NessieSpinner />
  if (gate.kind === 'unavailable') return <NessieNotice message={chatText(palette, 'Conversation unavailable')} />
  if (gate.kind !== 'ready') return <NessieErrorState layout="inline"
    message={chatText(palette, 'Conversation unavailable')} onRetry={() => {
      setGate({ kind: 'pending' })
      setAttempt(value => value + 1)
    }} />
  return children(gate.work)
}

export function TicketWorkComposer({ work, palette, navigate, children }: {
  work: ChatRecord | null; palette: ConversationPalette; navigate: (path: string) => void; children: ReactNode
}) {
  if (!work) return children
  const line = work.viewerCanPost ? reasons[string(work.messageOutcome)]
    : 'Only people who can edit this ticket’s board can write in its work thread.'
  const title = string(work.taskTitle)
  return <View>
    {line && <NessieNotice message={chatText(palette, line)}>
      {work.viewerCanPost === true && title && <NessieButton title={chatText(palette, 'Open %@', title)} size="compact" variant="plain"
        onPress={() => navigate('/projects/' + string(work.projectId) + '/board?task=' + encodeURIComponent(string(work.taskId)))} />}
    </NessieNotice>}
    {work.viewerCanPost === true && children}
  </View>
}
