import { z } from 'zod'

import { VoiceSessionLimitsSchema } from './voice.js'

/**
 * A call whose audio runs through Nessie rather than straight to a provider.
 *
 * `POST /api/voice/sessions` answers with this, instead of a Gemini Live
 * credential, when the agent speaks with a Grok voice and the client said it
 * can stream (`serverMedia`). The client then opens
 * `/api/voice/sessions/:voiceSessionId/media` with its own session token and
 * exchanges raw audio: mono little-endian 16-bit PCM at `sampleRate`, in both
 * directions, as binary WebSocket frames. Nessie holds the paid Ledger session,
 * detects turns, runs tools as the caller and relays the agent's speech. No
 * provider credential reaches the client.
 */
export const ServerVoiceSessionSchema = z.object({
  transport: z.literal('server'),
  voiceSessionId: z.string().uuid(),
  provider: z.literal('xai'),
  model: z.string().min(1),
  voiceName: z.string().min(1),
  sampleRate: z.literal(24_000),
  limits: VoiceSessionLimitsSchema,
  channelId: z.string().uuid(),
  threadId: z.string().uuid(),
  agentId: z.string().uuid(),
  agentName: z.string().min(1),
})
export type ServerVoiceSession = z.infer<typeof ServerVoiceSessionSchema>

/**
 * JSON control frames the client sends on the media socket. Binary frames
 * are microphone audio.
 *
 * `played` reports that the audio before a `mark` finished playing: it is the
 * playback cursor an interruption truncates the agent's context to, the same
 * contract a phone line's mark acknowledgements give.
 */
export const ServerVoiceClientFrameSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('played'), mark: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('end') }).strict(),
])
export type ServerVoiceClientFrame = z.infer<typeof ServerVoiceClientFrameSchema>

/**
 * JSON control frames Nessie sends on the media socket. Binary frames are the
 * agent's speech; each is followed by its `mark`.
 *
 * `clear` drops queued speech because the person talked over the agent.
 * `assistant_text` is what the agent said, for the transcript. `ended` says
 * how the call finished: `recorded` once the provider's usage was settled,
 * `held` when it ended without a complete receipt, `failed` when it never
 * started.
 */
export const ServerVoiceServerFrameSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('mark'), mark: z.string().min(1).max(64) }),
  z.object({ type: z.literal('clear') }),
  z.object({ type: z.literal('assistant_text'), text: z.string().min(1) }),
  z.object({ type: z.literal('ended'), outcome: z.enum(['recorded', 'held', 'failed']) }),
])
export type ServerVoiceServerFrame = z.infer<typeof ServerVoiceServerFrameSchema>
