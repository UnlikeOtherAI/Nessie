import assert from 'node:assert/strict'

/**
 * Prove every supported foreground control has a distinct advertised WebMCP
 * control ref with the operations the DOM adapter says it can perform.
 *
 * `inventory` is injectable so rendered application journeys can use their own
 * root-scoped fixture inventory. Pass a previously captured inventory to keep
 * its DOM census atomic with the snapshot. When omitted, the local capabilities
 * fixture provides it as `window.capabilitiesFixture.coverageInventory()`.
 */
export async function assertAdvertisedCoverage(page, snapshot, label, inventory) {
  assert.equal(snapshot.status, 'observed', `${label}: inspection completed`)
  assert.equal(snapshot.value.truncated, false, `${label}: the inventory is complete`)
  const controls = snapshot.value.controls
  const refs = controls.map(({ ref }) => ref)
  assert.equal(new Set(refs).size, refs.length, `${label}: every observed ref is unique`)

  const current = typeof inventory === 'function'
    ? await inventory()
    : inventory ?? await page.evaluate(() => window.capabilitiesFixture.coverageInventory())
  assert.equal(current.excluded.unnamed, 0, `${label}: every visible control has a usable name`)
  const used = new Set()
  for (const candidate of current.supported) {
    const index = controls.findIndex((control, controlIndex) => !used.has(controlIndex)
      && control.role === candidate.role && control.name === candidate.name
      && candidate.operations.every((operation) => control.operations?.includes(operation)))
    assert.notEqual(index, -1,
      `${label}: missing ${candidate.role} "${candidate.name}" ${candidate.operations}`)
    assert.ok(controls[index].ref, `${label}: ${candidate.role} "${candidate.name}" has no live ref`)
    used.add(index)
  }
  return { supported: current.supported.length, excluded: current.excluded }
}
