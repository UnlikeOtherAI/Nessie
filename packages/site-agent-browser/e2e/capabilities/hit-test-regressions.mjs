import assert from 'node:assert/strict'

export const describeHitTestFailure = async (page, label) => page.evaluate((name) => {
  const selector = name === 'Advanced options' ? 'summary' : 'tr'
  const target = [...document.querySelectorAll(selector)]
    .find((element) => element.textContent?.trim() === name)
  if (!target) return { target: null }
  const rect = target.getBoundingClientRect()
  const describe = (element) => element && ({ tag: element.tagName, id: element.id,
    role: element.getAttribute('role'), ariaLabel: element.getAttribute('aria-label') })
  const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  return { target: describe(target), rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    center, hit: describe(document.elementFromPoint(center.x, center.y)),
    scroll: { x: window.scrollX, y: window.scrollY },
    openLayers: [...document.querySelectorAll('dialog[open], [popover]:popover-open')]
      .slice(0, 8).map(describe) }
}, label)

export const runHitTestRegressions = async ({ page, inspect, execute }) => {
  const partialBounds = await page.evaluate(() => window.capabilitiesFixture
    .coverHitTarget('hit-test-action', 'partial'))
  const partialSnapshot = await inspect()
  const partialAction = partialSnapshot.value.controls.find(({ name }) => name === 'Hit test action')
  assert.ok(partialAction, 'A partially covered button remains indexed')
  assert.deepEqual(await execute('page_click', { ref: partialAction.ref }), { status: 'dispatched' },
    'A partially covered button uses an exposed point')
  const dispatchedPoint = await page.evaluate(() => window.capabilitiesFixture.getHitTargetClickPoint())
  assert.ok(dispatchedPoint, 'The dispatched click records its selected browser point')
  const [dispatchedX, dispatchedY] = dispatchedPoint.split(',').map(Number)
  assert.ok(dispatchedX < partialBounds.cover.left || dispatchedX > partialBounds.cover.right
    || dispatchedY < partialBounds.cover.top || dispatchedY > partialBounds.cover.bottom,
  'The dispatched point is outside the cover and matches a browser-confirmed hit target')

  await page.evaluate(() => window.capabilitiesFixture.clearHitTargetCover())
  await page.evaluate(() => window.capabilitiesFixture.coverHitTarget('hit-test-action', 'full'))
  const fullSnapshot = await inspect()
  const fullAction = fullSnapshot.value.controls.find(({ name }) => name === 'Hit test action')
  assert.ok(fullAction, 'A fully covered button remains indexed for an explicit safe refusal')
  assert.deepEqual(await execute('page_click', { ref: fullAction.ref }),
    { status: 'failed', error: 'covered' }, 'A fully covered button is never dispatched')
  await page.evaluate(() => window.capabilitiesFixture.clearHitTargetCover())

  const nestedOnlySnapshot = await inspect()
  const nestedOnlyRow = nestedOnlySnapshot.value.controls.find(({ role, name }) =>
    role === 'control' && name === 'Nested only action')
  assert.ok(nestedOnlyRow, 'The nested-action-only row is indexed independently from its button')
  const nestedCoverage = await page.evaluate(() => {
    const row = document.querySelector('#nested-only-row')
    const button = document.querySelector('#nested-only-action')
    row.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    const rect = row.getBoundingClientRect()
    const buttonRect = button.getBoundingClientRect()
    const points = [0.5, 0.1, 0.9].flatMap((fy) => [0.5, 0.1, 0.9].map((fx) => ({
      x: rect.left + rect.width * fx,
      y: rect.top + rect.height * fy,
    })))
    return { row: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      button: { left: buttonRect.left, right: buttonRect.right, top: buttonRect.top, bottom: buttonRect.bottom },
      samples: points.map(({ x, y }) => {
        const hit = document.elementFromPoint(x, y)
        return Boolean(hit && (hit === button || button.contains(hit)))
      }) }
  })
  assert.ok(nestedCoverage.samples.every(Boolean),
    `The row grid is exposed only through its nested button: ${JSON.stringify(nestedCoverage)}`)
  assert.deepEqual(await execute('page_click', { ref: nestedOnlyRow.ref }),
    { status: 'failed', error: 'covered' }, 'A row cannot claim a point owned only by its nested button')
}
