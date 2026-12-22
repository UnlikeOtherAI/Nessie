import {
  isTaskDependencyErrorCode, isTaskHierarchyErrorCode, taskDependencyRefusalSentence, taskHierarchyRefusalSentence,
} from '@nessie/schemas'

/**
 * A shared ticket function's typed refusal, said in words the model can act
 * on. The route maps the same codes to statuses (`sendTaskActivityError`);
 * here each one names what to read or do instead, so the agent corrects its
 * call rather than retrying the same one.
 */

/** A board source's refusal: its own words already name the remedy. */
export const throwIfSourceRefused = (outcome: { error?: string; detail?: string }): void => {
  if (
    outcome.error === 'SOURCE_READ_ONLY' ||
    outcome.error === 'SOURCE_REJECTED' ||
    outcome.error === 'ASSIGNEE_NOT_LINKED' ||
    outcome.error === 'SOURCE_UNAVAILABLE'
  ) {
    throw new Error(outcome.detail ?? 'The source refused that change.')
  }
}

/** A label that is not one of the ticket's board's, or belongs to another source. */
export const throwIfLabelRefused = (outcome: { error?: string }): void => {
  if (outcome.error === 'LABEL_NOT_ON_BOARD') {
    throw new Error('That label is not on this ticket\'s board. Read them with ticket_labels_read.')
  }
  if (outcome.error === 'LABEL_NOT_IN_TASK_SOURCE') {
    throw new Error('That label belongs to a different external source than this ticket, so it cannot be set here.')
  }
}

/** A type that is not one of the types of the board the ticket is on, or lands on. */
export const throwIfTypeRefused = (outcome: { error?: string }): void => {
  if (outcome.error === 'TYPE_NOT_ON_BOARD') {
    throw new Error(
      'That type is not one of the types of this ticket\'s board. Read the board\'s types with ticket_board_read.',
    )
  }
}

/**
 * An epic rule the shared writer refused (docs/standards/ticket-types-and-epics.md):
 * a parent that is not an epic, an epic in an epic, another board's epic, a
 * closed one, an epic that still holds tickets, an epic in a sprint, or a
 * board whose task pool changed during the placement transaction.
 */
export const throwIfHierarchyRefused = (
  outcome: { error?: string; count?: number },
  options: { moving?: boolean } = {},
): void => {
  if (outcome.error === 'GROUP_CHANGED') {
    throw new Error('The board changed while ordering tickets. Read it with ticket_board_read before retrying.')
  }
  if (isTaskHierarchyErrorCode(outcome.error)) {
    const refusal = { error: outcome.error, ...(outcome.count === undefined ? {} : { count: outcome.count }) }
    throw new Error(taskHierarchyRefusalSentence(refusal, options))
  }
}

/** Creation may only land a native ticket on a regular board. */
export const throwTaskCreateRefusal = (
  outcome: { error: string; count?: number; dependsOnTaskId?: string },
): never => {
  if (outcome.error === 'BOARD_MANAGED') {
    throw new Error('Create native tickets on a regular board; this board is managed by its source.')
  }
  throwIfLabelRefused(outcome)
  throwIfTypeRefused(outcome)
  throwIfHierarchyRefused(outcome)
  if (isTaskDependencyErrorCode(outcome.error)) {
    throw new Error(taskDependencyRefusalSentence({ error: outcome.error, dependsOnTaskId: outcome.dependsOnTaskId }))
  }
  throw new Error(['PROJECT_NOT_FOUND', 'ITERATION_NOT_FOUND', 'BOARD_NOT_FOUND'].includes(outcome.error)
    ? 'Project, board or iteration not found.' : 'Assignee or owner is not available to you.')
}
