import { encodeMulawSample } from './audio-codec.js'

/** Why Nessie, not a person, ended a call: its organisation ran out of credits,
 * or the call reached the longest a phone call can last.
 */
export type TelephoneCallEnding = 'credits_exhausted' | 'time_limit'

/** The warning plays this long before the funded end, and the goodbye begins this long before it. */
export const TELEPHONE_WARNING_LEAD_MS = 60_000
export const TELEPHONE_FAREWELL_LEAD_MS = 20_000

const SAMPLE_RATE = 8_000
const tone = (milliseconds: number, hertz: number) => Buffer.from(Array.from(
  { length: SAMPLE_RATE * milliseconds / 1000 }, (_, index) => {
    // A short fade at each edge keeps the beep from clicking.
    const edge = Math.min(index, SAMPLE_RATE * milliseconds / 1000 - index, 80) / 80
    return encodeMulawSample(Math.round(Math.sin(2 * Math.PI * hertz * index / SAMPLE_RATE) * 9_000 * edge))
  }))
const silence = (milliseconds: number) => Buffer.alloc(SAMPLE_RATE * milliseconds / 1000, encodeMulawSample(0))

/** Three short 880 Hz beeps as 8 kHz G.711 mu-law, ready for a Twilio media stream. */
export const telephoneWarningBeeps = (): Buffer =>
  Buffer.concat([tone(180, 880), silence(160), tone(180, 880), silence(160), tone(180, 880), silence(200)])

const FAREWELL: Record<TelephoneCallEnding, string> = {
  credits_exhausted: 'The organisation paying for this call has run out of credits, so the call must end now.',
  time_limit: 'This call has reached the longest time a telephone call can last, so it must end now.',
}

/** What the goodbye session is told. The model, not code, chooses the
 * language: it speaks the one the conversation has been in.
 */
export const telephoneFarewellInstructions = (ending: TelephoneCallEnding): string => [
  FAREWELL[ending],
  'Say one short closing message to the caller, in the language you have been speaking with them:'
    + ' tell them why the call is ending, then say goodbye. Do not ask a question, call a tool or start'
    + ' anything new; this is the last thing you say on this call.',
].join(' ')
