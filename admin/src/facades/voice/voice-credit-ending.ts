/** A browser call whose next session UOA refused for want of credits carries on
 * until the current one runs out: three beeps a minute before, a goodbye the
 * model says in the call's own language, then the app hangs up.
 */
export const CREDIT_WARNING_LEAD_MS = 60_000
export const CREDIT_RETRY_LEAD_MS = 35_000
export const CREDIT_FAREWELL_LEAD_MS = 20_000
export const CREDIT_HANG_UP_LEAD_MS = 3_000

/** Handed to the model as an instruction; it chooses the words and the language. */
export const CREDIT_FAREWELL_NOTICE = 'Notice from Nessie, not from the person: the organisation paying for'
  + ' this call has run out of credits, so the call ends in a few seconds. Tell the person this briefly, in'
  + ' the language you have been speaking with them, and say goodbye. Do not start anything new.'

/** Schedules the ending against the time left on the current session. */
export const scheduleCreditEnding = (left: number, steps: {
  warn: () => void; retry: () => void; farewell: () => void; hangUp: () => void
}): Array<ReturnType<typeof setTimeout>> => ([
  [CREDIT_WARNING_LEAD_MS, steps.warn],
  [CREDIT_RETRY_LEAD_MS, steps.retry],
  [CREDIT_FAREWELL_LEAD_MS, steps.farewell],
  [CREDIT_HANG_UP_LEAD_MS, steps.hangUp],
] as const).map(([lead, run]) => setTimeout(run, Math.max(0, left - lead)))

type AudioContextConstructor = new () => AudioContext

/** Three short 880 Hz beeps through the speaker; the call's own audio keeps playing. */
export const playCreditWarningBeeps = async (): Promise<void> => {
  const Context = (globalThis as { AudioContext?: AudioContextConstructor }).AudioContext
    ?? (globalThis as { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext
  if (!Context) return
  const context = new Context()
  try {
    const start = context.currentTime + 0.05
    for (let beep = 0; beep < 3; beep += 1) {
      const at = start + beep * 0.34
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.frequency.value = 880
      gain.gain.setValueAtTime(0, at)
      gain.gain.linearRampToValueAtTime(0.2, at + 0.01)
      gain.gain.setValueAtTime(0.2, at + 0.17)
      gain.gain.linearRampToValueAtTime(0, at + 0.18)
      oscillator.connect(gain).connect(context.destination)
      oscillator.start(at)
      oscillator.stop(at + 0.19)
    }
    await new Promise((resolve) => setTimeout(resolve, 1_200))
  } finally {
    await context.close().catch(() => undefined)
  }
}
