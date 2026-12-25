/**
 * How wide the list beside a screen is on Android, in dp. The Channels pages
 * draw their own (`channelsWidth`), and every other section has a menu beside
 * them (`menuWidth`). A window narrower than 720 has room for one of them only.
 */
export function androidPageColumns(address: string | undefined, available: number, menu: boolean, percent?: number) {
  const single = { channelsWidth: 0, menuWidth: 0 }
  if (!address || available < 720) return single
  const path = address.split('?')[0].replace(/\/$/, '')
  const clamp = (width: number) => Math.round(Math.min(available * 0.4, Math.max(280, width)))
  if (path.startsWith('/channels/') || ['/threads', '/alerts', '/unread-messages'].includes(path)) {
    return { ...single, channelsWidth: clamp(available / 3) }
  }
  if (path === '/channels' || !menu) return single
  return { ...single, menuWidth: clamp(percent === undefined ? available / 3 : available * percent / 100) }
}
