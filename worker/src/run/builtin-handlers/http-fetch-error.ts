export class HttpFetchError extends Error {
  override readonly name = 'HttpFetchError'

  /** The response's HTTP status when the server answered with one; never read back from the message. */
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}
