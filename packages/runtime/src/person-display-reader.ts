/** Request-owned display projection; no lower layer may substitute durable SSO profile fields. */
export type PersonDisplayNameReader = (
  userIds: readonly string[],
) => Promise<ReadonlyMap<string, string | null>>
