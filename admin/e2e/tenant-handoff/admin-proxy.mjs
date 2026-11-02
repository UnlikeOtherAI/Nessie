import { ADMIN_URL } from '../navigation/lib/config.mjs'

// Vite dependency responses can await the source crawl. Keep their requests
// outside the source queue, while bounding the many locale/module connections.
export const createAdminProxy = context => {
  let active = 0
  const waiting = []
  return async route => {
    const url = new URL(route.request().url())
    const source = !url.pathname.startsWith('/node_modules/.vite/deps/')
    if (source && active >= 8) await new Promise(done => waiting.push(done))
    if (source) active++
    try {
      const response = await context.request.get(`${ADMIN_URL}${url.pathname}${url.search}`, {
        timeout: 120_000, maxRetries: 2,
      })
      return await route.fulfill({ response })
    } finally { if (source) { active--; waiting.shift()?.() } }
  }
}
