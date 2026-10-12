/**
 * The two choosing steps of Add number: tick numbers (the first is ticked for the person), Next, then name them
 * and press the priced button. `numbers` ticks exactly those instead of the first; `names` fills their names.
 */
export const purchaseNumbers = async (dialog, { numbers, names = {}, price = 'Add 1 number · EUR 5.50/month' } = {}) => {
  await dialog.getByRole('checkbox').first().waitFor({ state: 'attached' })
  if (numbers) {
    for (const box of await dialog.getByRole('checkbox').all()) {
      const label = await box.evaluate((node) => node.labels?.[0]?.textContent ?? '')
      if (numbers.includes(label) !== await box.isChecked()) await box.click()
    }
  }
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog.getByRole('heading', { name: 'Name your numbers', exact: true }).waitFor()
  for (const [number, name] of Object.entries(names)) await dialog.getByLabel(number, { exact: true }).fill(name)
  await dialog.getByRole('button', { name: price, exact: true }).click()
}
