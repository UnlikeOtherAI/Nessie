import { useCallback, useSyncExternalStore } from 'react'
import { requireOptionalNativeModule } from 'expo-modules-core'
import type { ChatSession } from './session'
import { type ChatRecord, string } from './conversation-model'

export type ChatMediaSelection = { uri: string; name: string; mimeType: string }
type ChatMediaModule = {
  newId(): string
  copy(text: string): Promise<void>
  pick(photosAndVideos: boolean): Promise<ChatMediaSelection | null>
  openPreview(uri: string, mimeType: string): Promise<boolean>
  startRecording(owner: string): Promise<void>
  stopRecording(owner: string): Promise<ChatMediaSelection | null>
  discardRecording(owner: string, uri: string | null): Promise<void>
}

export const chatMedia = requireOptionalNativeModule<ChatMediaModule>('NessieChatMedia')
export const newMessageKey = () => chatMedia?.newId() ?? globalThis.crypto?.randomUUID?.() ?? ''

export type ComposerDraft = {
  text: string; alsoSend: boolean; attachments: ChatRecord[]; mentions: Record<string, string>
  messageKey: string; sending: boolean; attachmentBusy: boolean
}

const blankDraft: ComposerDraft = {
  text: '', alsoSend: false, attachments: [], mentions: {}, messageKey: '', sending: false, attachmentBusy: false,
}
type DraftStore = Pick<ChatSession, 'drafts'>
type UpdateDraft = ComposerDraft | ((current: ComposerDraft) => ComposerDraft)
const listeners = new WeakMap<DraftStore['drafts'], Map<string, Set<() => void>>>()

export const composerDraftKey = (channelId: string, threadId: string, rootId?: string) =>
  JSON.stringify([channelId, threadId, rootId ?? null])

export const readComposerDraft = (api: DraftStore, key: string): ComposerDraft =>
  (api.drafts.get(key) as ComposerDraft | undefined) ?? blankDraft

const payloadChanged = (before: ComposerDraft, after: ComposerDraft) => before.text !== after.text
  || before.alsoSend !== after.alsoSend || before.attachments !== after.attachments
  || before.mentions !== after.mentions

export function updateComposerDraft(api: DraftStore, key: string, update: UpdateDraft) {
  const before = readComposerDraft(api, key)
  const next = typeof update === 'function' ? update(before) : update
  if (next === before) return
  const keepKey = before.messageKey !== next.messageKey || !payloadChanged(before, next)
  const messageKey = keepKey ? next.messageKey : ''
  api.drafts.set(key, { ...next, messageKey })
  for (const notify of listeners.get(api.drafts)?.get(key) ?? []) notify()
}

export function useComposerDraft(api: DraftStore, key: string) {
  const store = api.drafts
  const subscribe = useCallback((notify: () => void) => {
    const keys = listeners.get(store) ?? new Map<string, Set<() => void>>()
    listeners.set(store, keys)
    const subscribers = keys.get(key) ?? new Set<() => void>()
    keys.set(key, subscribers)
    subscribers.add(notify)
    return () => {
      subscribers.delete(notify)
      if (!subscribers.size) keys.delete(key)
    }
  }, [store, key])
  const snapshot = useCallback(() => readComposerDraft(api, key), [api, key])
  const update = useCallback((next: UpdateDraft) => updateComposerDraft(api, key, next), [api, key])
  return [useSyncExternalStore(subscribe, snapshot), update] as const
}

export const messagePayload = (draft: ComposerDraft, messageKey: string, rootId?: string) => {
  const content = draft.text.trim()
  return {
    content,
    clientMessageId: messageKey,
    attachmentIds: draft.attachments.map(item => string(item.id)).filter(Boolean),
    agentMentions: Object.entries(draft.mentions)
      .filter(([, name]) => content.includes('@' + name)).map(([agentId]) => ({ type: 'agent', agentId })),
    ...(rootId ? { rootMessageId: rootId, alsoSendToChannel: draft.alsoSend } : {}),
  }
}
