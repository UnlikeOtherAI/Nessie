import { installTransport } from '../platform-skills/transport.mjs'

/** Reuse the existing actual-SPA Skills boundary without Playwright interception. */
export const createPlatformHeaderFixture = async ({ published = true, folder = false } = {}) => {
  let respond
  const { state, id } = await installTransport({
    addInitScript: async () => {},
    routeWebSocket: async () => {},
    route: async (_pattern, handler) => { respond = handler },
  })
  if (!published) state.skills[0].publishedReleaseId = null
  return {
    state, respond,
    path: `/admin/advanced/skills/${id(1)}${folder ? `?folder=${id(71)}` : ''}`,
    connect: socket => socket.onMessage(() => socket.send(JSON.stringify({
      type: 'subscribed', scopes: [], snapshot: { agents: [] },
    }))),
  }
}
