import assert from 'node:assert/strict'

/** Exercise the supported browser-only boundary on the real routed Finance page. */
export const inspectFinancePrivacy = async (page, sourceUrl, privateMarkers = []) => {
  const result = await page.evaluate(async sourceUrl => {
    const { createPageTools, captureSiteAgentScreenshot, siteAgentHostRoots } = await import(sourceUrl)
    const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document),
      epoch: () => location.pathname, showHelp: () => false, back: () => false })
    let serializedCapture = ''
    const serialize = XMLSerializer.prototype.serializeToString
    try {
      const observation = await tools.execute('page_inspect', {})
      XMLSerializer.prototype.serializeToString = function (node) {
        const value = serialize.call(this, node)
        serializedCapture += value
        return value
      }
      const root = siteAgentHostRoots(document)[0]
      if (!root) throw Error('No current page root')
      let screenshot = null
      let disposition = 'captured'
      try { screenshot = await captureSiteAgentScreenshot(document, root) } catch (error) {
        if (!(error instanceof Error) || error.message !== 'screenshot_unsupported_content') throw error
        disposition = 'withheld_unsupported_content'
      }
      return { observation, serializedCapture, screenshot, disposition }
    } finally { XMLSerializer.prototype.serializeToString = serialize; tools.dispose() }
  }, sourceUrl)
  assert.equal(result.observation.status, 'observed', 'The actual page interface must inspect the current route')
  if (result.screenshot)
    assert.ok(result.serializedCapture.length > 0, 'Inspect the DOM actually serialized into the delivered screenshot')
  for (const marker of ['Live Harbour Studio', 'Casey Morgan', 'one@example.invalid', 'two@example.invalid', ...privateMarkers]) {
    assert.equal(JSON.stringify(result.observation).includes(marker), false, 'Page inspection disclosed ' + marker)
    assert.equal(result.serializedCapture.includes(marker), false, 'Screenshot serialization disclosed ' + marker)
  }
  if (result.screenshot) {
    assert.equal(result.screenshot.mime, 'image/jpeg')
    assert.ok(result.screenshot.dataUrl.startsWith('data:image/jpeg;base64,'))
  } else assert.equal(result.disposition, 'withheld_unsupported_content')
  return { screenshot: result.screenshot, disposition: result.disposition,
    controls: result.observation.value.controls.length }
}
