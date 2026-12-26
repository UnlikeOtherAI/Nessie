import { registerActivityRoutes } from '../../routes/activity.js'
import { registerAlertRoutes } from '../../routes/alerts.js'
import { registerCallRoutes } from '../../routes/calls.js'
import { registerChannelRoutes } from '../../routes/channels.js'
import { registerChannelsHomeRoute } from '../../routes/channels-home.js'
import { registerDeviceRoutes } from '../../routes/devices.js'
import { registerEventRoutes } from '../../routes/events.js'
import { registerFavoriteRoutes } from '../../routes/favorites.js'
import { registerLiveProgressRoutes } from '../../routes/live-progress.js'
import { registerMeetingLinkRoutes } from '../../routes/meeting-links.js'
import { registerRelatedRoutes } from '../../routes/related.js'
import { registerSearchRoutes } from '../../routes/search.js'
import { registerThreadRoutes } from '../../routes/threads.js'
import { registerVoiceRoutes } from '../../routes/voice.js'
import { registerWebPushRoutes } from '../../routes/web-push.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps } = context
  registerChannelRoutes(app, deps)
  registerChannelsHomeRoute(app, deps)
  registerCallRoutes(app, deps)
  registerMeetingLinkRoutes(app, deps)
  registerDeviceRoutes(app, deps)
  registerLiveProgressRoutes(app, deps)
  registerWebPushRoutes(app, deps)
  registerFavoriteRoutes(app, deps)
  registerAlertRoutes(app, deps)
  registerEventRoutes(app, deps)
  registerThreadRoutes(app, deps)
  registerSearchRoutes(app, deps)
  registerRelatedRoutes(app, deps)
  registerActivityRoutes(app, deps)
  registerVoiceRoutes(app, deps)
}
