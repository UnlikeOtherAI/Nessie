import { graphJson, MICROSOFT_GRAPH_BASE, type FetchLike } from '../http.js'
import { htmlToText, identityName, isRecord, readArray, readString } from './values.js'

/** Microsoft Teams through Graph, as the signed-in person (work or school accounts). */

export type TeamsChatSummary = {
  id: string
  topic: string | null
  chatType: string | null
  members: string[]
  lastUpdated: string | null
  webUrl: string | null
}

export type TeamsMessage = {
  id: string
  from: string | null
  sentAt: string | null
  text: string
  messageType: string | null
}

export type TeamsTeamSummary = { id: string; name: string; description: string | null }
export type TeamsChannelSummary = {
  id: string
  name: string
  description: string | null
  membershipType: string | null
}

const pageValues = (body: unknown): Record<string, unknown>[] =>
  readArray(isRecord(body) ? body.value : undefined).filter(isRecord)

const toMessage = (message: Record<string, unknown>): TeamsMessage => {
  const content = isRecord(message.body) ? readString(message.body.content) ?? '' : ''
  const html = isRecord(message.body) && readString(message.body.contentType)?.toLowerCase() === 'html'
  return {
    id: readString(message.id) ?? '',
    from: identityName(message.from),
    sentAt: readString(message.createdDateTime) ?? null,
    text: html ? htmlToText(content) : content,
    messageType: readString(message.messageType) ?? null,
  }
}

export const listTeamsChats = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { top: number },
): Promise<TeamsChatSummary[]> => {
  const query = new URLSearchParams({ $expand: 'members', $top: String(input.top) })
  const { body } = await graphJson(fetchImpl, 'chats.list', accessToken,
    `${MICROSOFT_GRAPH_BASE}/me/chats?${query.toString()}`)
  return pageValues(body).map((chat) => ({
    id: readString(chat.id) ?? '',
    topic: readString(chat.topic) ?? null,
    chatType: readString(chat.chatType) ?? null,
    members: readArray(chat.members).filter(isRecord)
      .flatMap((member) => (readString(member.displayName) ? [readString(member.displayName) as string] : [])),
    lastUpdated: readString(chat.lastUpdatedDateTime) ?? null,
    webUrl: readString(chat.webUrl) ?? null,
  }))
}

export const listTeamsChatMessages = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { chatId: string; top: number },
): Promise<TeamsMessage[]> => {
  const { body } = await graphJson(fetchImpl, 'chats.messages.list', accessToken,
    `${MICROSOFT_GRAPH_BASE}/chats/${encodeURIComponent(input.chatId)}/messages?$top=${input.top}`)
  return pageValues(body).map(toMessage)
}

export const listJoinedTeams = async (
  fetchImpl: FetchLike,
  accessToken: string,
): Promise<TeamsTeamSummary[]> => {
  const { body } = await graphJson(fetchImpl, 'joinedTeams.list', accessToken,
    `${MICROSOFT_GRAPH_BASE}/me/joinedTeams?$select=id,displayName,description`)
  return pageValues(body).map((team) => ({
    id: readString(team.id) ?? '',
    name: readString(team.displayName) ?? '',
    description: readString(team.description) ?? null,
  }))
}

export const listTeamChannels = async (
  fetchImpl: FetchLike,
  accessToken: string,
  teamId: string,
): Promise<TeamsChannelSummary[]> => {
  const { body } = await graphJson(fetchImpl, 'channels.list', accessToken,
    `${MICROSOFT_GRAPH_BASE}/teams/${encodeURIComponent(teamId)}/channels`
      + '?$select=id,displayName,description,membershipType')
  return pageValues(body).map((channel) => ({
    id: readString(channel.id) ?? '',
    name: readString(channel.displayName) ?? '',
    description: readString(channel.description) ?? null,
    membershipType: readString(channel.membershipType) ?? null,
  }))
}

export const listChannelMessages = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { teamId: string; channelId: string; top: number },
): Promise<TeamsMessage[]> => {
  const { body } = await graphJson(fetchImpl, 'channels.messages.list', accessToken,
    `${MICROSOFT_GRAPH_BASE}/teams/${encodeURIComponent(input.teamId)}/channels/`
      + `${encodeURIComponent(input.channelId)}/messages?$top=${input.top}`)
  return pageValues(body).map(toMessage)
}

/** Messages go as plain text: an agent's words are never rendered as markup. */
const textBody = (text: string) => ({ body: { contentType: 'text', content: text } })

export const sendTeamsChatMessage = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { chatId: string; text: string },
): Promise<TeamsMessage> => {
  const { body } = await graphJson(fetchImpl, 'chats.messages.send', accessToken,
    `${MICROSOFT_GRAPH_BASE}/chats/${encodeURIComponent(input.chatId)}/messages`, { body: textBody(input.text) })
  return toMessage(isRecord(body) ? body : {})
}

export const sendTeamsChannelMessage = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { teamId: string; channelId: string; text: string; subject?: string },
): Promise<TeamsMessage> => {
  const { body } = await graphJson(fetchImpl, 'channels.messages.send', accessToken,
    `${MICROSOFT_GRAPH_BASE}/teams/${encodeURIComponent(input.teamId)}/channels/`
      + `${encodeURIComponent(input.channelId)}/messages`,
    { body: { ...textBody(input.text), ...(input.subject ? { subject: input.subject } : {}) } })
  return toMessage(isRecord(body) ? body : {})
}

/**
 * A Teams meeting the person organises, for a call link. Graph requires a
 * work or school account; it answers a personal account with an error.
 */
export const createTeamsMeeting = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { subject: string; start: Date; end: Date },
): Promise<{ joinUrl: string }> => {
  const { body } = await graphJson(fetchImpl, 'onlineMeetings.create', accessToken,
    `${MICROSOFT_GRAPH_BASE}/me/onlineMeetings`, {
      body: {
        subject: input.subject,
        startDateTime: input.start.toISOString(),
        endDateTime: input.end.toISOString(),
      },
    })
  const joinUrl = isRecord(body) ? readString(body.joinWebUrl) : undefined
  if (!joinUrl || !joinUrl.startsWith('https://')) {
    throw new Error('[comms-microsoft] Graph returned no Teams join link')
  }
  return { joinUrl }
}
