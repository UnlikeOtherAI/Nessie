// Load only the journey requested: the connection control does not need chat or the Designer.
Object.assign(window, { chatgptFixtureStage: 'entry' })
if (new URLSearchParams(location.search).has('chatgpt-model')) {
  await import('./chatgpt-model-fixture')
} else {
  await import('./fixture')
}
export {}
