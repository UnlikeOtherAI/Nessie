export type WebPushConfig = {
  enabled: boolean
  publicKey: string | null
  registeredEndpoints: string[]
}

/** Apply a subscription change without mutating the cached config. */
export const updateRegisteredEndpoints = (
  current: WebPushConfig | undefined,
  endpoint: string,
  subscribed: boolean,
): WebPushConfig | undefined => current && ({
  ...current,
  registeredEndpoints: subscribed
    ? [...new Set([...current.registeredEndpoints, endpoint])]
    : current.registeredEndpoints.filter((registered) => registered !== endpoint),
})
