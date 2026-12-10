import type { FastifyInstance } from 'fastify'
import { attachTwilioMediaSocket,
  type OpenPhoneAudioConversation } from '../services/voice/telephony/twilio-media-socket.js'
import { twilioMediaUrl, verifyTwilioMediaUpgrade } from
  '../services/voice/telephony/twilio-media-upgrade.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { openPaidPhoneAudio } from '../services/voice/telephony/phone-audio-runtime.js'
import type { RouteDeps } from './types.js'

/** A provider session is required before accepting Twilio audio. */
export const registerPhoneMediaRoute = (app: FastifyInstance, deps: RouteDeps,
  sms: CommsSmsRuntime | null, open: OpenPhoneAudioConversation | null = null): void => {
  const backend = open ?? (sms && deps.ledgerIdentity
    ? openPaidPhoneAudio({ assuranceResolver: deps.uoaAssuranceResolver, files: deps.fileService,
      prisma: deps.prisma, sms, identity: deps.ledgerIdentity }) : null)
  app.get('/realtime/twilio/media/', { websocket: true, config: { public: true } },
    (socket, request) => {
      if (!sms || !backend || request.url !== '/realtime/twilio/media/'
        || !verifyTwilioMediaUpgrade({ publicUrl: twilioMediaUrl(sms.publicInboundUrl),
          authToken: sms.provider.config.webhookAuthToken,
          signature: request.headers['x-twilio-signature'] })) {
        socket.close(1008, 'Voice connection unavailable')
        return
      }
      attachTwilioMediaSocket({ socket, prisma: deps.prisma,
        accountSid: sms.provider.config.accountSid, open: backend })
    })
}
