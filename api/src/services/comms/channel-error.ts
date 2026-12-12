export class CommsChannelError extends Error {
  constructor(readonly status: number, readonly code: string, message: string,
    readonly field?: string, readonly details?: Record<string, unknown>) {
    super(message)
    this.name = 'CommsChannelError'
  }
}
