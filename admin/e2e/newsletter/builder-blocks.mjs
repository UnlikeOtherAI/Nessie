import assert from 'node:assert/strict'

/**
 * Every block, as a person adds it: in the builder of an empty draft, each of
 * the thirty-one is pressed in the block list (from the Add block sheet on a
 * phone), one or two of its settings are changed in its fields, and at the end
 * the canvas is pictured beside "as it will arrive" — the Preview dialog's
 * sent HTML — at the same width, so the two can be compared by eye.
 *
 * Each step names a setting by the label a person reads and a choice by its
 * words; `stock` chooses one of Nessie's pictures through the picker.
 */
const STEPS = [
  ['Heading', [['Style', 'Display'], ['Alignment', 'Centre']]],
  ['Text', [['Size', 'Large'], ['Quieter tone', 'Yes']]],
  ['Picture', [['stock'], ['Width', 'Half'], ['Corners', 'Circle']]],
  ['Button', [['Look', 'Outline'], ['Button width', 'Full width']]],
  ['Logo', [['Size', 'Large']]],
  ['Social', [['Icon shape', 'In a circle'], ['Size', 'Large']]],
  ['Section', [['Shape', 'Box'], ['Space inside', 'Large']]],
  ['Card', [['Space inside', 'Large'], ['Corners', 'Very rounded']]],
  ['Columns', [['Widths', 'Four equal'], ['On a phone', 'Two across'], ['Vertical alignment', 'Middle']]],
  ['Divider', [['Thickness', 'Large'], ['Length', 'Short']]],
  ['Spacer', [['Height', 'Small']]],
  ['Hero', [['stock'], ['Height', 'Large'], ['Words sit', 'Bottom']]],
  ['Gallery', [['Arrangement', 'Two across'], ['Corners', 'Square']]],
  ['Video', [['stock'], ['Caption', '=Two minutes on how it is made']]],
  ['Feature', [['Arrangement', 'One above the other'], ['Alignment', 'Centre']]],
  ['Badge', [['Look', 'Outline'], ['Shape', 'Square']]],
  ['Quote', [['Alignment', 'Centre']]],
  ['Person', [['stock'], ['Arrangement', 'One above the other']]],
  ['Rating', [['Stars', '3']]],
  ['Stat', [['Size', 'Large'], ['Number', '=12k']]],
  ['Steps', [['Mark', 'Ticks']]],
  ['Table', [['Look', 'Striped'], ['Last row is the total', 'Yes']]],
  ['Faq', [['Look', 'Plain']]],
  ['Event', [['Day', '=24']]],
  ['Progress', [['Per cent done', '=80']]],
  ['Menu', [['Between links', 'Line']]],
  ['Product', [['stock'], ['Arrangement', 'Side by side'], ['Was', '=39']]],
  ['Products', [['In a row', '3'], ['On a phone', 'Two across']]],
  ['Price', [['Was', '=39'], ['Size', 'Large']]],
  ['Pricing', [['Colour', 'choose']]],
  ['Coupon', [['Code', '=SAVE20']]],
]

/** The field a setting's label names, in the panel or sheet of the selected block's settings. */
const field = (tab, label) => tab.locator('.nl-builder-fields').getByText(label, { exact: true }).first()
  .locator('xpath=ancestor::*[.//input or .//select or .//textarea or .//button][1]')

const change = async (tab, label, value) => {
  const at = field(tab, label)
  await at.waitFor({ timeout: 30_000 })
  if (value === 'choose') return at.getByRole('button', { name: 'Choose a colour' }).click()
  if (value.startsWith('=')) {
    const box = at.locator('input, textarea').first()
    await box.fill(value.slice(1))
    return box.blur()
  }
  const select = at.locator('select')
  if (await select.count() > 0) return select.first().selectOption({ label: value })
  return at.getByText(value, { exact: true }).first().click()
}

/** One of Nessie's pictures, through the picker: the stock tab, then the first scene of the industry shown. */
const stock = async (tab) => {
  await field(tab, 'Picture').getByRole('button', { name: /Choose a picture|Change picture/ }).click()
  const dialog = tab.getByRole('dialog', { name: 'Choose a picture' })
  await dialog.getByText(/Nessie.s pictures/).first().click()
  await dialog.getByRole('button', { name: /: Scene 1$/ }).first().click()
  await dialog.waitFor({ state: 'detached', timeout: 30_000 })
}

/** Closes the phone's settings sheet as a person does: Escape from inside it, else a tap outside it. */
const closeSheet = async (tab) => {
  const sheet = tab.getByRole('dialog').first()
  await sheet.getByRole('heading').first().click()
  await tab.keyboard.press('Escape')
  try {
    await sheet.waitFor({ state: 'detached', timeout: 3_000 })
  } catch {
    await tab.getByLabel(/^Close /).first().click()
    await sheet.waitFor({ state: 'detached', timeout: 10_000 })
  }
}

/** A frame is pictured whole only while it fits the window, so the window is made as tall as the email. */
const TALL = 7_000

export const walkEveryBlock = async ({ pathFor, press, see, tab, width }) => {
  const narrow = width < 1024
  const frame = tab.locator('iframe#preview-frame').contentFrame()
  for (const [type, settings] of STEPS) {
    if (narrow) await tab.getByRole('button', { exact: true, name: 'Add block' }).click()
    // The builder draws each block twice in the list, once as what is dragged.
    await tab.getByTestId(`drawer-item:${type}`).getByRole('button').first().click()
    await frame.locator('.nl-agent-block').first().waitFor({ timeout: 60_000 })
    if (narrow) await tab.getByRole('button', { name: /^Edit / }).click()
    for (const [label, value] of settings) {
      if (label === 'stock') await stock(tab)
      else await change(tab, label, value)
    }
    if (narrow) await closeSheet(tab)
  }
  await see(tab, 'Saved')
  const blocks = await frame.locator('.nl-agent-block').count()
  assert.ok(blocks >= STEPS.length, `${blocks} blocks on the canvas`)
  const viewport = tab.viewportSize()
  await tab.setViewportSize({ height: TALL, width })
  // Nothing selected, so no outline stands between the two pictures.
  if (!narrow) await tab.getByRole('button', { exact: true, name: 'Email style' }).click()
  await tab.waitForTimeout(1500)
  await tab.locator('iframe#preview-frame').screenshot({ animations: 'disabled', path: pathFor(`blocks-canvas-${width}.png`) })
  await press(tab, 'Preview')
  const dialog = tab.getByRole('dialog')
  if (narrow) await dialog.getByRole('radio', { name: 'Phone' }).click()
  await dialog.locator('iframe').waitFor({ timeout: 60_000 })
  await tab.waitForTimeout(2500)
  await dialog.locator('iframe').screenshot({ animations: 'disabled', path: pathFor(`blocks-arrives-${width}.png`) })
  await tab.keyboard.press('Escape')
  if (viewport) await tab.setViewportSize(viewport)
  return blocks
}
