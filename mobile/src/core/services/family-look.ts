import { personColours, type PersonColour } from '../../../../admin/src/components/features/team-calendar/days'
import { familyViewer, presentationOf } from '../../../../admin/src/navigation/family-sections'
import type { CoreService, CoreServiceContext } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { readData, rowsOf, textOf, type Fields } from '../navigation/read'
import { topOf } from '../navigation/reducer'
import { startPulse, type Front, type Report } from './pulse'

const PEOPLE = '/api/v1/tasks/assignees'
/** A colour changes when a person picks one, which the next screen they open brings along. */
export const FAMILY_LOOK_MS = 60_000

type Person = { id: string; name: string; colour: string }

const COLOURS: ReadonlySet<string> = new Set<PersonColour>(['orange', 'blue', 'green', 'violet', 'pink', 'sun'])
const isColour = (value: string): value is PersonColour => COLOURS.has(value)

/**
 * Every person of the family in one colour: the one they chose, or their turn in the order of their
 * ids. The rule of `useFamilyColours` on the web, so nobody changes colour between two devices.
 */
export const familyPeople = (rows: readonly Fields[]): Person[] => {
  const people = rows.map(row => ({ id: textOf(row.id), name: textOf(row.displayName), chosen: textOf(row.colour) }))
    .filter(({ id }) => id !== '').sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const colours = personColours(people.map(({ id, chosen }) =>
    ({ userId: id, colour: isColour(chosen) ? chosen : null })))
  return people.map(({ id, name }) => ({ id, name, colour: colours.get(id) ?? 'family' }))
}

type LookCore = Pick<AppCore, 'chrome' | 'navigation' | 'store'>

/** Whose screens Nessie Family draws, and the colour of everybody in it, for every screen at once. */
export class FamilyLookWatch {
  private core: LookCore | null = null

  constructor(private readonly parts: { front: Front; report: Report }) {}

  attach(core: LookCore): void { this.core = core }

  readonly service: CoreService = { name: 'family look', start: context => {
    if (!this.core) throw new Error('The family look starts before the core that shows it.')
    return this.watch(this.core, context)
  } }

  private watch(core: LookCore, context: CoreServiceContext): () => void {
    let people: Person[] = []
    const draw = (): void =>
      core.chrome.dressFamily({ view: presentationOf(familyViewer(context.session().me)), people })
    // Who is looking is known at once. The colours follow when they are read.
    draw()
    const pulse = startPulse({
      context, ...this.parts, every: FAMILY_LOOK_MS,
      run: async wanted => {
        const rows = rowsOf(await readData(context.request, PEOPLE))
        if (!wanted()) return
        people = familyPeople(rows)
        draw()
      },
    })
    let at = topOf(core.navigation.getView().state)?.key
    const stops = [
      pulse.stop,
      core.store.subscribe(({ next }) => { if (next.phase === 'signed-in') draw() }),
      core.navigation.subscribe(() => {
        const next = topOf(core.navigation.getView().state)?.key
        if (next === at) return
        at = next
        pulse.again()
      }),
    ]
    return () => { for (const stop of stops) stop() }
  }
}
