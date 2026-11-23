import { z } from 'zod'

// The voices an agent can be given, and the name an agent record stores. Kept
// apart from `voice.ts` so the agent record, which the admin's start-up script
// parses, carries the names and not the voice-call contracts.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

/**
 * The voices an agent can be given.
 *
 * A curated constant rather than a lookup, because Google publishes no API
 * that enumerates Gemini Live's prebuilt voices — the Live documentation
 * lists them as fixed names, and `models.get` does not return them. Routing
 * the question through Ledger would only put the same hardcoded list one hop
 * further away. Which voices to *offer* is a product choice regardless.
 *
 * `description` is what a person choosing one needs: what it sounds like.
 */
export const GEMINI_LIVE_VOICES = [
  { name: 'Charon', description: 'Low and even. The default.' },
  { name: 'Puck', description: 'Brighter and quicker.' },
  { name: 'Kore', description: 'Warm, unhurried.' },
  { name: 'Fenrir', description: 'Deep, deliberate.' },
  { name: 'Aoede', description: 'Light and airy.' },
  { name: 'Leda', description: 'Soft, close.' },
  { name: 'Orus', description: 'Firm and clear.' },
  { name: 'Zephyr', description: 'Crisp and energetic.' },
] as const

export const VOICE_NAMES = GEMINI_LIVE_VOICES.map((voice) => voice.name)
export const DEFAULT_VOICE_NAME = 'Charon'

/** A voice an agent may be assigned. Validated against the curated set. */
export const VoiceNameSchema = z.enum([
  'Charon', 'Puck', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr',
])
export type VoiceName = z.infer<typeof VoiceNameSchema>

export const VoiceOptionSchema = z.object({
  name: VoiceNameSchema,
  description: z.string().min(1),
})
export type VoiceOption = z.infer<typeof VoiceOptionSchema>
