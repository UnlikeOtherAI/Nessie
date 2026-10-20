import { liveResponseReceipt } from './requests.mjs'

/** Await this reload's GET, even when the persisted team control renders first. */
export const reloadPilot = async (page, verifyTeam) => {
  const pendingResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/site-agent/pilot').catch(() => null)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await verifyTeam()
  const response = await pendingResponse
  return response ? liveResponseReceipt(response) : null
}
