/** Raw token bundles are persisted only behind a purpose-bound encrypted opaque reference. */
export type SecretStore = {
  put: (input: {
    accessToken: string
    refreshToken?: string
    expiresIn?: number
    tokenType?: string
    tokenEndpoint?: string
    clientId?: string
    clientSecret?: string
    resource?: string
  }) => Promise<string>
}
