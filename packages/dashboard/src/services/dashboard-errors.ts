/** Shared failure independent of service composition and barrel imports. */
export class DashboardServiceError extends Error {
  constructor(readonly httpStatus: number, readonly code: string, message: string) {
    super(message)
    this.name = 'DashboardServiceError'
  }
}
