// The screens the Projects docs show, as fixture addresses and steps.
const P = 'd3000000-0000-4000-8000-000000000001'
const B = 'd4000000-0000-4000-8000-000000000001'
const T = 'db000000-0000-4000-8000-000000000001'
/** The open dialog with a margin of the page around it. */
const dialog = async (page) => {
  const box = await page.getByRole('dialog').last().boundingBox()
  const pad = 32
  return {
    height: box.height + 2 * pad, width: box.width + 2 * pad, x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad),
  }
}
const top = (height) => async () => ({ height, width: 1280, x: 0, y: 0 })
const project = (path = '') => ({ path: `/projects/${P}${path}` })

export const cases = {
  overview: { query: project() },
  'plan-project': { query: { ...project(), kickoff: 'new' } },
  'overview-signals': { query: { ...project(), kickoff: 'started', quality: 'active' }, height: 1400 },
  board: { query: project('/board'), width: 1680, height: 900 },
  list: { query: project('/board?view=list') },
  ticket: { height: 900, query: project(`/board?task=${T}`) },
  checklist: { height: 900, query: project(`/board?task=${T}&taskTab=checklist`) },
  create: { clip: dialog, query: { ...project(), create: '1' } },
  settingsGeneral: { height: 1000, query: project('/settings') },
  settingsPeople: { clip: top(560), query: project('/settings?section=people') },
  settingsBoards: { query: project('/settings?section=boards') },
  settingsFields: { clip: top(420), query: project('/settings?section=fields') },
  boardGeneral: { clip: top(620), height: 1000, query: { path: `/projects/${P}/boards/${B}/settings` } },
  boardColumns: { clip: top(660), height: 900, query: { path: `/projects/${P}/boards/${B}/settings?tab=columns` } },
  boardTypes: { query: { path: `/projects/${P}/boards/${B}/settings?tab=types` } },
  boardLabels: { query: { path: `/projects/${P}/boards/${B}/settings?tab=labels` } },
  boardSources: { query: { path: `/projects/${P}/boards/${B}/settings?tab=sources` } },
  connectSource: { height: 900, query: { path: `/projects/${P}/boards/${B}/settings?tab=sources` },
    steps: [(page) => page.getByRole('button', { name: 'Connect a source' }).click()] },
  newBoard: { clip: dialog, query: project('/settings?section=boards'), steps: [(page) => page.getByRole('button', { name: 'New board' }).first().click()] },
  archive: { clip: dialog, query: project(), steps: [
    (page) => page.getByRole('button', { name: 'Project actions for Spring menu launch' }).click(),
    (page) => page.getByRole('menuitem', { name: 'Archive project' }).click(),
  ] },
  phoneBoard: { height: 844, query: project('/board'), width: 390 },
  phoneTicket: { height: 844, query: project(`/board?task=${T}`), width: 390 },
}
