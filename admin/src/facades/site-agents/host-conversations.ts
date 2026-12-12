import { ApiClientError } from '@nessie/client-core'
import { SiteAgentChatResponseSchema, SiteAgentHostConversationListSchema,
  SiteAgentHostResourceReferenceSchema, SiteAgentHostTranscriptSchema, SiteAgentHostTurnSchema } from '@nessie/schemas'
import { z } from 'zod'
import type { SiteAgentChatApi } from './chat'

type Post = (method: string, body: unknown, signal?: AbortSignal) => Promise<unknown>
type Message = z.infer<typeof SiteAgentHostTranscriptSchema>['messages'][number]
type Submission = { clientTurnId: string; conversationId: string | null; instanceId: string; text: string }
const Round = z.object({ answer: SiteAgentChatResponseSchema,
  actionDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  activityVersion: z.number().int().nonnegative() }).strict()

/** The controller serializes selection and acceptance; history never resumes issued page actions. */
export const createHostConversationApi = (post: Post) => {
  let conversationId: string | null = null
  let active: { id: string; instanceId: string; roundIndex: number; actionDigest: string | null } | null = null
  let pendingSubmission: Submission | null = null
  let starting = false
  let ending: Promise<unknown> = Promise.resolve()
  let selection: AbortController | null = null
  let generation = 0
  let displayedVersion = 0
  let nextMessageCursor: string | null = null
  let elsewhere = false
  const listeners = new Set<() => void>()
  const changed = () => { for (const listener of listeners) listener() }
  const canSend = () => !starting && !selection && !active && !elsewhere
  const session = {
    canSend,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    begin: async (text: string, instanceId: string) => {
      if (!canSend()) throw new Error('conversation_busy')
      starting = true; changed()
      try {
        await ending.catch(() => undefined)
        if (!pendingSubmission || pendingSubmission.text !== text || pendingSubmission.instanceId !== instanceId
          || pendingSubmission.conversationId !== conversationId) {
          pendingSubmission = { clientTurnId: crypto.randomUUID(), conversationId, instanceId, text }
        }
        const submission = pendingSubmission
        const turn = SiteAgentHostTurnSchema.parse(await post('turns/start', {
          ...(submission.conversationId ? { conversationId: submission.conversationId } : {}),
          clientTurnId: submission.clientTurnId, instanceId, text,
        }))
        if (turn.status !== 'running') throw new Error('turn_interrupted')
        conversationId = turn.conversationId
        active = { id: turn.turnId, instanceId, roundIndex: 0, actionDigest: null }
        pendingSubmission = null
        return turn.turnId
      } finally { starting = false; changed() }
    },
    finish: async (turnId: string, status: 'stopped' | 'interrupted') => {
      const turn = active
      if (!turn || turn.id !== turnId) return
      active = null
      const pending = post('turns/stop', { turnId, instanceId: turn.instanceId, status })
      ending = pending
      try { await pending } finally { changed() }
    },
    recordCards: async (turnId: string, cards: z.infer<typeof SiteAgentHostResourceReferenceSchema>[],
      signal: AbortSignal) => {
      const turn=active
      if(!turn || turn.id!==turnId) throw new Error('turn_interrupted')
      const result=z.object({cards:z.array(SiteAgentHostResourceReferenceSchema).min(1).max(4),
        activityVersion:z.number().int().nonnegative()}).strict().parse(await post('turns/cards',{
        turnId,roundIndex:turn.roundIndex-1,instanceId:turn.instanceId,cards,
      },signal))
      if(active!==turn || signal.aborted) throw new Error('turn_interrupted')
      displayedVersion=result.activityVersion; changed()
      return result.cards
    },
    claim: async (turnId: string, signal: AbortSignal) => {
      const turn = active
      if (!turn || turn.id !== turnId || !turn.actionDigest) throw new Error('turn_interrupted')
      await post('turns/claim', { turnId, instanceId: turn.instanceId,
        roundIndex: turn.roundIndex - 1, actionDigest: turn.actionDigest }, signal)
      if (active !== turn || signal.aborted) throw new Error('turn_interrupted')
      turn.actionDigest = null
    },
  }
  const chat: SiteAgentChatApi['chat'] = async (input, signal) => {
    const turn = active
    if (!turn) throw new Error('turn_interrupted')
    let response: z.infer<typeof Round>
    try {
      response = Round.parse(await post('turns/round', { turnId: turn.id, roundIndex: turn.roundIndex, input }, signal))
    } catch (error) {
      if (active === turn && error instanceof ApiClientError && error.code === 'SITE_AGENT_ROUND_ABANDONED') {
        turn.roundIndex += 1; turn.actionDigest = null
      }
      throw error
    }
    if (active !== turn || signal.aborted) throw new Error('turn_interrupted')
    turn.roundIndex += 1
    turn.actionDigest = response.actionDigest
    displayedVersion = response.activityVersion
    changed()
    return response.answer
  }
  const read = async (id: string, instanceId: string, commit: (messages: Message[]) => void, earlier = false) => {
    if (active || starting) throw new Error('conversation_busy')
    selection?.abort()
    const controller = new AbortController()
    selection = controller
    const version = ++generation
    changed()
    try {
      await ending.catch(() => undefined)
      const result = SiteAgentHostTranscriptSchema.parse(await post('conversations/read', {
        conversationId: id, instanceId, ...(earlier && nextMessageCursor ? { beforeTurnId: nextMessageCursor } : {}),
      }, controller.signal))
      if (controller.signal.aborted || version !== generation || active || starting) return null
      conversationId = id
      if (!earlier) displayedVersion = result.activityVersion
      nextMessageCursor = result.nextCursor
      elsewhere = result.runningElsewhere
      commit(result.messages)
      return result
    } finally {
      if (selection === controller) { selection = null; changed() }
    }
  }
  return {
    session, chat, read,
    getConversationId: () => conversationId,
    getDisplayedVersion: () => displayedVersion,
    getMessageCursor: () => nextMessageCursor,
    isSelecting: () => Boolean(selection),
    isRunningElsewhere: () => elsewhere,
    subscribe: session.subscribe,
    list: async (cursor?: string) => SiteAgentHostConversationListSchema.parse(
      await post('conversations/list', cursor ? { cursor } : {})),
    newConversation: (commit: (messages: Message[]) => void) => {
      if (active || starting) return false
      ++generation; selection?.abort(); selection = null
      conversationId = null; displayedVersion = 0; nextMessageCursor = null; elsewhere = false
      pendingSubmission = null; commit([]); changed()
      return true
    },
    markRead: async (id: string, throughVersion: number) => {
      if (id !== conversationId || throughVersion > displayedVersion) return
      await post('conversations/mark-read', { conversationId: id, throughVersion })
    },
  }
}
