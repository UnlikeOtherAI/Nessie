import assert from 'node:assert/strict'

/** Label and error references must name the input, never the capability fieldset. */
export const assertModelFieldDom = async page => {
  const result = await page.getByRole('combobox').first().evaluate(input => {
    const all = [...document.querySelectorAll('[id]')]
    const related = all.filter(element => element.id.startsWith('agent-model')
      || element.id.startsWith('agent-custom-model'))
    const label = document.querySelector(`label[for="${input.id}"]`)
    return {
      labelControl: label?.control === input,
      uniqueIds: related.every(element => all.filter(other => other.id === element.id).length === 1),
      errorTargets: (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
        .every(id => all.filter(element => element.id === id).length === 1),
    }
  })
  assert.deepEqual(result, { labelControl: true, uniqueIds: true, errorTargets: true })
}
