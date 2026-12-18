import { ApiClientError } from '@nessie/client-core'

/** Keep the request and its id across renewal, timeouts, throttling and uncertain delivery. */
export const conversationRequestRefused = (error: unknown): error is ApiClientError =>
  error instanceof ApiClientError && error.status >= 400 && error.status < 500
    && ![401, 408, 429].includes(error.status)
