/** The API this build sends its bearers to, by the address of its web app. */
export function nativeChatApiOrigin(adminUrl: string, configured?: string): string | undefined {
  try {
    const admin = new URL(adminUrl)
    // Nessie and Nessie Family are served from their own addresses by one API.
    const hosted = admin.origin === 'https://app.nessie.works' || admin.origin === 'https://family.nessie.works'
    const expected = configured?.trim() || (hosted ? 'https://api.nessie.works' : admin.origin)
    const api = new URL(expected)
    if (api.username || api.password || api.pathname !== '/' || api.search || api.hash) return undefined
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname)
    if (api.protocol !== 'https:' && !(api.protocol === 'http:' && loopback && api.origin === admin.origin)) return undefined
    return api.origin
  } catch { return undefined }
}
