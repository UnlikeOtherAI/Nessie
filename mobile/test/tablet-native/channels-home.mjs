/** Where each part of the combined Channels read comes from when an app reads it on its own. */
const parts = {
  me: '/api/auth/me',
  channels: '/api/v1/messaging/channels',
  projects: '/api/v1/tasks/projects',
  users: '/api/v1/identity/users',
  agents: '/api/v1/agents?scope=all',
  favorites: '/api/v1/messaging/favorites',
  assistant: '/api/v1/messaging/personal-assistant',
  locked: '/api/v1/messaging/channels/locked',
  attention: '/api/v1/messaging/alerts/summary',
  inboxUnread: '/api/v1/messaging/channels/inbox/unread',
  presence: '/api/v1/identity/presence',
  products: '/api/v1/integrations/products',
}

export const CHANNELS_HOME = '/api/v1/messaging/channels/home'

/** The combined read, put together from the active fixture's own answers so the two can never differ. */
export async function channelsHome(origin, authorization) {
  const entries = await Promise.all(Object.entries(parts).map(async ([name, path]) => {
    const response = await fetch(origin + path, { headers: { authorization, 'x-fixture-part': '1' } })
    const { data } = await response.json()
    return [name, response.ok ? data : null]
  }))
  return { ...Object.fromEntries(entries), incomplete: [] }
}
