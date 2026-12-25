/** A browser API that has no native form and that no hosted Admin screen is known to reach. */
export class UnavailableBrowserApiError extends Error {
  constructor(readonly api: string) {
    super(`The hosted Admin code reached ${api}, which has no native form (mobile/src/admin-host/browser)`)
    this.name = 'UnavailableBrowserApiError'
  }
}

let report: (error: UnavailableBrowserApiError) => void = () => undefined

/** Callers often catch what a browser API throws, so the report goes out before the error does. */
export const reportUnavailable = (listener: (error: UnavailableBrowserApiError) => void): void => {
  report = listener
}

export const unavailable = (api: string): never => {
  const error = new UnavailableBrowserApiError(api)
  report(error)
  if (__DEV__) console.error(error.message)
  throw error
}
