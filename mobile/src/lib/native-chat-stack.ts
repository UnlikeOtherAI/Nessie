type Route = { key: string; address: string; parent: string | null }
export type ChatPage<T> = { key: string; address: string; api: T }

/** Mirror the accepted web history. A replacement grant can address an existing Fragment by its route. */
export function admitChatPage<T>(pages: ChatPage<T>[], route: Route, api: T): ChatPage<T>[] {
  const index = pages.findIndex(page => page.key === route.key || page.address === route.address)
  if (index >= 0) {
    if (index === pages.length - 1 && pages[index].api === api) return pages
    return [...pages.slice(0, index), { ...pages[index], api }]
  }
  const next = { key: route.key, address: route.address, api }
  return pages.length && pages[pages.length - 1].address === route.parent ? [...pages, next] : [next]
}
