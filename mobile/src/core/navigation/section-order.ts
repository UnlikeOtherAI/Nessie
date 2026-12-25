import type { MeResponse } from '../contract'
import { fieldsOf, readData, textOf } from './read'
import { savedOrder } from './sections'

type Request = Parameters<typeof readData>[0]

const withOrder = (me: MeResponse, order: readonly string[]): MeResponse => {
  const { preferences } = me.user
  const navigationSections = { ...preferences?.navigationSections, [me.context.teamId]: [...order] }
  return { ...me, user: { ...me.user, preferences: { ...preferences, navigationSections } as typeof preferences } }
}

/**
 * The order to save for what the person arranged. A section they cannot see
 * now, such as one the team switched off, keeps its place, so an unrelated
 * drag does not lose it. A project that is not shown is dropped: the server
 * refuses an order that names one that is gone.
 */
export const orderToSave = (saved: readonly string[], arranged: readonly string[]): string[] => {
  const shown = new Set(arranged)
  const kept = saved.filter(id => shown.has(id) || !id.startsWith('project:'))
  const remaining = [...shown]
  return [...new Set([...kept, ...shown])].map(id => shown.has(id) ? remaining.shift() ?? id : id)
}

/**
 * Saves the order of a person's sections in their open team. `learn` hears the
 * new order at once and the server's own answer after it.
 */
export const saveSectionOrder = async (
  request: Request, me: MeResponse, arranged: readonly string[], learn: (me: MeResponse) => void,
): Promise<void> => {
  const { teamId } = me.context
  const order = orderToSave(savedOrder(me), arranged)
  learn(withOrder(me, order))
  const answer = await readData(request, '/api/auth/me/navigation-sections', {
    method: 'PATCH', body: { teamId, order },
  })
  const { user, context } = fieldsOf(answer)
  // The ids are what the core relies on. Everything else in it is the server's own copy of `me`.
  if (textOf(fieldsOf(user).id) !== me.user.id || textOf(fieldsOf(context).teamId) !== teamId) return
  learn(answer as MeResponse)
}
