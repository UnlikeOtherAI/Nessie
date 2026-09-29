/**
 * Epics: a ticket whose type has the `epic` role holds other tickets of its own
 * board, one level deep (docs/standards/ticket-types-and-epics.md). These are
 * the refusals the one hierarchy writer answers — every ticket writer, every
 * route and every tool reaches the same code for the same rule:
 *
 * - `PARENT_NOT_FOUND`: no epic by that id this ticket can be put in (none at
 *   all, or none the caller may read, or a ticket with no board to hold it).
 * - `PARENT_NOT_EPIC`: a parent is a ticket whose type holds tickets (H2).
 * - `EPIC_CANNOT_HAVE_PARENT`: an epic is in no epic — one level (H3).
 * - `PARENT_OTHER_BOARD`: an epic and its tickets share one board (H4).
 * - `PARENT_CLOSED`: a new epic is open — not archived, failed or cancelled (H5).
 * - `EPIC_HAS_CHILDREN`: a ticket that holds tickets keeps an epic's type, and
 *   moves to no other board while it holds them (H6).
 * - `EPIC_NOT_IN_ITERATION`: an epic is in no sprint, whose points would count
 *   its tickets' work twice (H8).
 *
 * The admin words each one beside the field it names; an agent's tool answers
 * with its sentence. Neither ever shows the code.
 */
export const TASK_HIERARCHY_ERROR_CODES = [
  'PARENT_NOT_FOUND',
  'PARENT_NOT_EPIC',
  'EPIC_CANNOT_HAVE_PARENT',
  'PARENT_OTHER_BOARD',
  'PARENT_CLOSED',
  'EPIC_HAS_CHILDREN',
  'EPIC_NOT_IN_ITERATION',
] as const
export type TaskHierarchyErrorCode = (typeof TASK_HIERARCHY_ERROR_CODES)[number]

/** The body key a refusal is about, so a form can put its sentence on that field. */
export const TASK_HIERARCHY_ERROR_FIELDS = ['parentTaskId', 'typeId', 'iterationId', 'columnId'] as const
export type TaskHierarchyErrorField = (typeof TASK_HIERARCHY_ERROR_FIELDS)[number]

export const isTaskHierarchyErrorCode = (value: unknown): value is TaskHierarchyErrorCode =>
  typeof value === 'string' && (TASK_HIERARCHY_ERROR_CODES as readonly string[]).includes(value)

/**
 * A refusal in the words an agent reads back from a tool. `count` is the
 * number of tickets an epic holds, for `EPIC_HAS_CHILDREN`; `moving` says the
 * refusal answered a move to another board rather than a change of type.
 */
export const taskHierarchyRefusalSentence = (
  refusal: { error: TaskHierarchyErrorCode; count?: number },
  options: { moving?: boolean } = {},
): string => {
  switch (refusal.error) {
    case 'PARENT_NOT_FOUND':
      return 'No epic with that id can hold this ticket: it does not exist, you cannot read it, '
        + 'or this ticket has no board.'
    case 'PARENT_NOT_EPIC':
      return 'That ticket is not an epic, so it cannot hold tickets.'
    case 'EPIC_CANNOT_HAVE_PARENT':
      return 'An epic cannot be inside another epic. Take it out of its epic first, or give it a type '
        + 'that is not an epic.'
    case 'PARENT_OTHER_BOARD':
      return 'That epic is on another board. A ticket can only be in an epic on its own board.'
    case 'PARENT_CLOSED':
      return 'That epic is archived, failed or cancelled, so it takes no new tickets.'
    case 'EPIC_HAS_CHILDREN': {
      const count = refusal.count ?? 0
      const held = count === 1 ? '1 ticket' : `${count} tickets`
      return options.moving
        ? `This epic holds ${held}, so it cannot move to another board. Move its tickets or take them out of it first.`
        : `This epic holds ${held}, so it must keep an epic type. Take its tickets out of it first.`
    }
    case 'EPIC_NOT_IN_ITERATION':
      return 'An epic stays out of sprints: plan its tickets into the sprint instead.'
  }
}
