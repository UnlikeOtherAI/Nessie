// A permalink names the stable organisation and team, even on a shared
// address. Its destination can only be a message in a conversation.
export type ChatMessageTarget = { organizationId: string; teamId: string; route: string }
const id = '[A-Za-z0-9_-]{1,128}'
const replies = `(?:/replies/${id})?`
const owners = [
  `/channels/${id}/threads/${id}${replies}`,
  `/family/chat/${id}(?:/threads/${id}/replies/${id})?`,
  `/comms/accounts/${id}/activity/threads/${id}${replies}`,
  `/projects/${id}/dashboards/${id}/designer${replies}`,
]
const messageRoute = new RegExp(`^(?:${owners.join('|')})[?]message=${id}$`)
const teamIdPattern = new RegExp(`^${id}$`)

export const chatMessageEntryPath = ({ organizationId, teamId, route }: ChatMessageTarget): string =>
  `/login?${new URLSearchParams({ org: organizationId, team: teamId, chat: route })}`

export const readChatMessageTarget = (search: string): ChatMessageTarget | null => {
  const params = new URLSearchParams(search)
  const organizationId = params.get('org') ?? ''
  const teamId = params.get('team') ?? ''
  const route = params.get('chat') ?? ''
  if (params.size !== 3 || !teamIdPattern.test(organizationId) || !teamIdPattern.test(teamId)
    || !messageRoute.test(route)) return null
  return { organizationId, teamId, route }
}
