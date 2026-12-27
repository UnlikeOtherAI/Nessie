/** Delay filtered reads within a fixture's own mock API until the runner has checked the pending state. */
export const createPeopleReadGate = () => {
  let held: Promise<void> | undefined
  return (url: URL) => {
    if (!/\/(recipients|signups|submissions)$/.test(url.pathname)) return
    const filter = url.searchParams.get('filter') ?? url.searchParams.get('state') ?? 'all'
    if (!url.searchParams.get('q') && filter === 'all') return
    if (!held) {
      document.documentElement.dataset.loadingPeople = 'true'
      held = new Promise<void>(resolve => window.addEventListener('comms:show-people', () => {
        delete document.documentElement.dataset.loadingPeople
        resolve()
      }, { once: true }))
    }
    return held
  }
}
