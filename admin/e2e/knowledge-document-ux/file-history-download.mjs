import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

/** Fail only the original file's first transfer. Retry must read its real bytes. */
export const checkFileHistoryDownload = async (page, history, file, bytes) => {
  const path = `/api/v1/knowledge/pages/${file.id}/versions/${file.latestVersion.id}/download`
  const button = history.getByRole('button', { name: 'Download this version', exact: true })
  const failed = history.getByRole('alert').filter({ hasText: 'Could not download this file. Try again.' })
  await page.route((url) => url.pathname === path, (route) => route.fulfill({ status: 503 }), { times: 1 })
  await button.click()
  await failed.waitFor()
  assert.equal(await button.isEnabled(), true)
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
  assert.equal(download.suggestedFilename(), file.title)
  assert.deepEqual(await readFile(await download.path()), bytes)
  await failed.waitFor({ state: 'detached' })
  assert.equal(await history.isVisible(), true)
}
