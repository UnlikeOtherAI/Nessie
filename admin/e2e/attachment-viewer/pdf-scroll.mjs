import assert from 'node:assert/strict'

// Measure the real page boxes, including those whose canvases are unmounted.
export const verifyPdfScroll = async (page, preview) => {
  const scroller = preview.getByTestId('pdf-page-scroll')
  await page.waitForFunction(() => [...document.querySelectorAll('[data-pdf-page]')]
    .every((frame) => frame.style.height.endsWith('px')))
  const geometry = () => scroller.evaluate((element) => ({
    height: element.scrollHeight,
    pages: [...element.children].map((frame) => ({
      height: frame.getBoundingClientRect().height,
      expected: Number.parseFloat(frame.style.height),
    })),
  }))
  const initial = await geometry()
  assert.equal(initial.pages.length, 20)
  for (const frame of initial.pages) {
    assert.ok(Math.abs(frame.height - frame.expected) < 1,
      `PDF page shrank from ${frame.expected} to ${frame.height}`)
  }
  const firstCanvas = await scroller.locator('[data-pdf-page="1"] canvas').elementHandle()
  for (const number of [10, 20, 5, 1]) {
    const target = scroller.locator(`[data-pdf-page="${number}"]`)
    await target.evaluate((frame) => {
      const parent = frame.parentElement
      parent.scrollTop += frame.getBoundingClientRect().top - parent.getBoundingClientRect().top - 12
    })
    await target.locator('canvas').waitFor()
    // The synthetic PDF has a blue rectangle at its centre; wait for pixels,
    // not just for a newly allocated (still blank) canvas.
    await page.waitForFunction((number) => {
      const canvas = document.querySelector(`[data-pdf-page="${number}"] canvas`)
      if (!canvas?.width) return false
      const pixel = canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data
      return pixel[2] > pixel[0] + 50 && pixel[3] === 255
    }, number)
    if (number === 20) {
      await scroller.locator('[data-pdf-page="1"] canvas').waitFor({ state: 'detached' })
      // A detached canvas can still retain its entire backing store.
      await page.waitForFunction((canvas) => canvas.width === 0 && canvas.height === 0, firstCanvas)
      await firstCanvas.dispose()
    }
    const samples = await scroller.evaluate(async (element) => {
      const samples = []
      for (let i = 0; i < 30; i += 1) {
        await new Promise(requestAnimationFrame)
        samples.push([element.scrollTop, element.scrollHeight])
      }
      return samples
    })
    for (const [top, height] of samples) {
      assert.ok(Math.abs(top - samples[0][0]) < 1, 'PDF jumped without reader input')
      assert.equal(height, initial.height, 'PDF scroll height changed as canvases were recycled')
    }
    assert.deepEqual(await geometry(), initial, 'PDF page dimensions changed during scrolling')
  }
}
