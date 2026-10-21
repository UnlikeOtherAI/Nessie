/**
 * Add number's choose step: tick numbers (the first is ticked for the person), name the ticked ones in the field
 * beside each, and press the priced button. `numbers` ticks exactly those instead of the first; `names` fills
 * their names.
 */
export const purchaseNumbers = async (dialog, { numbers, names = {}, price = 'Add 1 number · €5.50/month' } = {}) => {
  await dialog.getByRole('checkbox', { name: /^\+/ }).first().waitFor({ state: 'attached' })
  if (numbers) {
    for (const box of await dialog.getByRole('checkbox', { name: /^\+/ }).all()) {
      const label = await box.evaluate((node) => node.labels?.[0]?.textContent ?? '')
      if (numbers.includes(label) !== await box.isChecked()) await box.click()
    }
  }
  for (const [number, name] of Object.entries(names)) {
    await dialog.getByLabel(`Name for ${number} (optional)`, { exact: true }).fill(name)
  }
  await dialog.getByRole('button', { name: price, exact: true }).click()
}
