/** Normalize the root and team resource indicators across configured aliases. */
export function mcpResourceTeam(resource: string): string | null {
  const match = /^\/mcp\/teams\/([A-Za-z0-9._~-]{1,256})\/?$/.exec(new URL(resource).pathname)
  return match?.[1] ?? null
}

export function isThisResource(resource: string, origins: readonly string[]) {
  try {
    const url = new URL(resource)
    if (url.username || url.password || url.hash || url.search || !origins.includes(url.origin)) return false
    return ['', '/mcp'].includes(url.pathname.replace(/\/+$/, '')) || mcpResourceTeam(resource) !== null
  } catch {
    return false
  }
}
