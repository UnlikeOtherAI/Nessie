export class FinanceDraftError extends Error {
  constructor(readonly status: number, readonly code: string, readonly details?: Record<string, unknown>) {
    super(code)
  }
}
export const draftFailure = (status: number, code: string, details?: Record<string, unknown>): never => {
  throw new FinanceDraftError(status, code, details)
}
