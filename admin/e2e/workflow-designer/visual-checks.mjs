import assert from 'node:assert/strict'

function luminance(color) {
  const [r, g, b, alpha = 1] = color.match(/[\d.]+/g).map(Number)
  assert.equal(alpha, 1, 'opaque background or foreground ' + color)
  const linear = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  return .2126 * linear(r / 255) + .7152 * linear(g / 255) + .0722 * linear(b / 255)
}
function contrast(foreground, background, minimum) {
  const [low, high] = [luminance(foreground), luminance(background)].sort((a, b) => a - b)
  assert.ok((high + .05) / (low + .05) >= minimum, foreground + ' on ' + background)
}
async function applyTheme(page, theme) {
  await page.evaluate(async name => {
    document.documentElement.dataset.theme = name
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, theme)
}
export async function checkEditor(page, width) {
  for (const theme of ['daylight', 'midnight']) {
    await applyTheme(page, theme)
    const data = await page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="workflow-canvas"]')
      const bar = document.querySelector('.workflow-v2 > fieldset')
      const card = document.querySelector('[data-workflow-node-id="review"] [data-workflow-node-card]')
      const loop = canvas.querySelector('[data-workflow-connection="return:approval"] path')
      const bounds = canvas.getBoundingClientRect()
      const path = loop.getBoundingClientRect()
      const style = getComputedStyle(loop)
      return {
        width: innerWidth, overflow: Math.max(bar.scrollWidth - bar.clientWidth, document.documentElement.scrollWidth - innerWidth),
        canvas: getComputedStyle(canvas).backgroundColor, label: getComputedStyle(card.querySelector('button')).color,
        card: getComputedStyle(card).backgroundColor, edge: style.stroke, dash: style.strokeDasharray, arrow: style.markerEnd,
        visible: path.width > 20 && path.height > 4 && path.bottom <= bounds.bottom && path.top >= bounds.top &&
          path.left >= bounds.left && path.right <= bounds.right,
      }
    })
    assert.equal(data.width, width)
    assert.equal(data.overflow, 0)
    assert.ok(data.visible && data.dash !== 'none' && data.arrow !== 'none', JSON.stringify(data))
    assert.equal(luminance(data.canvas) < .2, theme === 'midnight')
    contrast(data.label, data.card, 4.5)
    contrast(data.edge, data.canvas, 3)
    for (const name of ['Advanced JSON', 'Draft', 'Save']) {
      const unobstructed = await page.getByText(name, { exact: true }).first().evaluate(el => {
        const box = el.getBoundingClientRect()
        return box.left >= 0 && box.right <= innerWidth &&
          el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
      })
      assert.ok(unobstructed, name + ' must be reachable')
    }
  }
}
export async function checkInspector(page) {
  for (const theme of ['daylight', 'midnight']) {
    await applyTheme(page, theme)
    const colors = await page.locator('.wf-inspector header').evaluate(header => {
      const field = header.closest('aside').querySelector('input')
      return [header, field].map(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor])
    })
    for (const [color, bg] of colors) contrast(color, bg, 4.5)
  }
}
