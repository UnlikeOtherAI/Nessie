/** Version 1 of the standalone Android page handoff. Both ends check the exact same addresses. */
export function isAndroidPage(address: string): boolean {
  if (address.includes('#') || address.includes('\\') || /[\u0000-\u001f]/.test(address)) return false
  const [path, query] = address.split(/\?(.*)/s, 2)
  if (path === '/alerts') return !query || /^unread=(1|true|0|false)$/.test(query)
  if (path === '/threads' || path === '/unread-messages') return !query
  if (path === '/channels/inbox/unread') return !query || /^section=(all|projects|direct|shared)$/.test(query)
  if (/^\/channels\/inbox\/(threads|direct|shared|projects\/[a-zA-Z0-9_-]+)$/.test(path ?? '')) return !query
  return /^\/comms\/tasks(?:\/(?:new|[\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12}))?\/?$/.test(path ?? '')
}
