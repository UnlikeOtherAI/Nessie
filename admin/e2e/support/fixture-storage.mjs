import assert from 'node:assert/strict'

// Only for the runners' fresh, isolated contexts. Use unrelated keys to
// catch origin-wide clears without ever putting a sign-in in storage.
export const markFixtureStorage = page => page.addInitScript(() => {
  if (window !== window.top || !location.pathname.startsWith('/e2e/')) return
  localStorage.setItem('fixture-unrelated-preference', 'retained')
  sessionStorage.setItem('fixture-unrelated-draft', 'retained')
})

export const checkFixtureStorage = async page => {
  const state = await page.evaluate(() => ({
    preference: localStorage.getItem('fixture-unrelated-preference') === 'retained',
    draft: sessionStorage.getItem('fixture-unrelated-draft') === 'retained',
    signIn: ['token', 'token-mode', 'session-snapshot', 'account-slot'].filter(key =>
      Object.hasOwn(localStorage, 'nessie.admin.' + key)),
  }))
  assert.deepEqual(state, { preference: true, draft: true, signIn: [] })
}
