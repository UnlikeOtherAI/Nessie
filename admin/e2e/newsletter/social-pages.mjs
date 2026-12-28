import assert from 'node:assert/strict'

// The standalone fixture keeps settings in memory. Read them through its API
// to distinguish a row still on screen from an address accepted by the server.
const savedPages = (tab, expected) => tab.waitForFunction(async links => {
  const response = await fetch('/api/v1/comms/newsletter/settings')
  const { data } = await response.json()
  const saved = data.brand.socialLinks.map(({ network, url }) => [network, url])
  return JSON.stringify(saved) === JSON.stringify(links)
}, expected)

export const verifySocialPages = async tab => {
  const add = tab.getByRole('button', { name: 'Add a page', exact: true })
  const address = name => tab.getByRole('textbox', { name: `Address of your ${name} page`, exact: true })
  const facebook = address('Facebook')
  const instagram = address('Instagram')
  const first = 'https://example.test/first'
  const second = 'https://example.test/second'
  const revised = 'https://example.test/revised'
  const problem = tab.getByRole('alert').filter({ hasText: 'Enter a complete address' })
  await add.click()
  await facebook.fill(first)
  await facebook.blur()
  await savedPages(tab, [['facebook', first]])

  await facebook.fill('unfinished')
  await facebook.blur()
  await problem.waitFor()
  assert.equal(await facebook.getAttribute('aria-invalid'), 'true')
  assert.equal(await facebook.getAttribute('aria-describedby'), await problem.getAttribute('id'))
  await add.click()
  await instagram.fill(second)
  await instagram.blur()
  await savedPages(tab, [['facebook', first], ['instagram', second]])
  assert.equal(await facebook.inputValue(), 'unfinished')

  await facebook.clear()
  await facebook.blur()
  await problem.waitFor()
  await savedPages(tab, [['facebook', first], ['instagram', second]])
  await facebook.fill(revised)
  await facebook.blur()
  await problem.waitFor({ state: 'hidden' })
  await savedPages(tab, [['facebook', revised], ['instagram', second]])
  await tab.getByRole('button', { name: 'Remove Facebook', exact: true }).click()
  await savedPages(tab, [['instagram', second]])
}
