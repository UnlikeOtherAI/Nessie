/** The provider or local redirect policy refused the submitted sign-in. */
export class AuthExchangeRejectedError extends Error {}

export const authorizationCodeExchangeError = (statusCode: number, message: string): Error & { statusCode: number } => {
  const error = [400, 401, 403, 422, 429].includes(statusCode)
    ? new AuthExchangeRejectedError(message)
    : new Error(message)
  return Object.assign(error, { statusCode })
}
