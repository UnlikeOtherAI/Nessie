/** One refusal type for device enrollment, credential admission and call lifecycle. */
export class VoiceSessionError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) {
    super(message)
    this.name = 'VoiceSessionError'
  }
}
