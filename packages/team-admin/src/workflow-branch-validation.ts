import {
  WORKFLOW_CLASSIFY_STEP_TYPE,
  WorkflowClassifierConfigSchema,
  listWorkflowClassifierOutcomes,
  readWorkflowStepBranch,
  type WorkflowStepBranch,
} from '@nessie/schemas'

/**
 * Save-time rules for the classifier step and the paths that leave it
 * (docs/standards/workflow-classifier.md). The graph stays a flat list; these
 * rules hold it to the shape of a tree written depth-first, which is what lets
 * the worker gate each step on one `branch` marker and nothing else.
 */

type WorkflowPathStep = {
  branch?: unknown
  id: string
  input?: Record<string, unknown>
  title?: string
  type: string
}

export type WorkflowStepPath = {
  /** Problems with this step's own place in the tree. */
  issues: string[]
  /** False when a referenced step is on another path and so will not have run. */
  sees: (stepId: string) => boolean
}

const labelOf = (step: WorkflowPathStep): string => step.title?.trim() || step.id

/** One key per path: the main path, or one outcome of one classifier. */
const pathKey = (branch: WorkflowStepBranch | undefined): string =>
  branch ? `${branch.step}\u0000${branch.outcome}` : ''

const formatIssuePath = (path: Array<string | number>): string =>
  path.reduce<string>(
    (text, segment) => typeof segment === 'number' ? `${text}[${segment}]` : text ? `${text}.${segment}` : segment,
    '',
  )

/** A classify step's `input` against the one contract the designer and worker share. */
export const validateWorkflowClassifierInput = (label: string, input: unknown): string[] => {
  const parsed = WorkflowClassifierConfigSchema.safeParse(input ?? {})
  if (parsed.success) return []
  return parsed.error.issues.map((issue) => {
    const where = formatIssuePath(issue.path)
    return `Classifier step "${label}" is not valid${where ? ` in "${where}"` : ''}: ${issue.message}.`
  })
}

/**
 * Where each step sits in the tree, in step order. A step's own `branch` is
 * read strictly: a marker that is present but does not parse is an issue, and
 * the step is then left out of the path rules rather than guessed onto one.
 */
export const resolveWorkflowStepPaths = (steps: WorkflowPathStep[]): WorkflowStepPath[] => {
  const indexById = new Map<string, number>()
  steps.forEach((step, index) => {
    if (!indexById.has(step.id)) indexById.set(step.id, index)
  })
  // `null` marks a step whose path is unknown because its marker is malformed.
  const branches = steps.map((step) =>
    step.branch === undefined ? undefined : readWorkflowStepBranch(step.branch) ?? null)

  /** The classifier a branch hangs from, when it is a real earlier classify step. */
  const classifierIndex = (branch: WorkflowStepBranch, before: number): number | undefined => {
    const index = indexById.get(branch.step)
    return index !== undefined && index < before && steps[index]!.type === WORKFLOW_CLASSIFY_STEP_TYPE
      ? index
      : undefined
  }

  // The first classifier on each path closes it for every later step.
  const closedBy = new Map<string, string>()

  return steps.map((step, index) => {
    const label = labelOf(step)
    const branch = branches[index]
    const issues: string[] = []

    if (branch === null) {
      issues.push(
        `Step "${label}" has an invalid branch — it needs "step" (the classifier's id) and "outcome" (one of its outcome ids).`,
      )
    } else {
      if (branch) {
        const target = indexById.get(branch.step)
        const classifier = classifierIndex(branch, index)
        if (target === undefined) {
          issues.push(`Step "${label}" is on a path of unknown step "${branch.step}".`)
        } else if (target >= index) {
          issues.push(
            `Step "${label}" is on a path of "${branch.step}", which does not come before it — a classifier comes before the steps on its paths.`,
          )
        } else if (classifier === undefined) {
          issues.push(`Step "${label}" is on a path of "${branch.step}", which is not a classifier step.`)
        } else {
          const outcomes = listWorkflowClassifierOutcomes(steps[classifier]!.input)
          const outcome = outcomes.find((candidate) => candidate.id === branch.outcome)
          if (!outcome) {
            issues.push(
              `Step "${label}" is on outcome "${branch.outcome}", which classifier "${labelOf(steps[classifier]!)}" does not have. Its outcomes: ${outcomes.map((candidate) => candidate.id).join(', ') || 'none'}.`,
            )
          } else if (outcome.stops) {
            issues.push(
              `Step "${label}" is on outcome "${branch.outcome}" of classifier "${labelOf(steps[classifier]!)}", which is set to stop — an outcome that stops cannot carry steps.`,
            )
          }
        }
      }

      const key = pathKey(branch)
      const closer = closedBy.get(key)
      if (closer !== undefined) {
        issues.push(
          `Step "${label}" comes after classifier "${closer}" on the same path — a classifier ends its path, so put "${label}" on one of its outcomes.`,
        )
      } else if (step.type === WORKFLOW_CLASSIFY_STEP_TYPE) {
        closedBy.set(key, label)
      }
    }

    // This step's path and every path above it, up to the main one.
    const visible = new Set<string>([''])
    let current = branch
    let before = index
    while (current) {
      visible.add(pathKey(current))
      const classifier = classifierIndex(current, before)
      if (classifier === undefined) break
      before = classifier
      current = branches[classifier]
    }

    return {
      issues,
      sees: (stepId) => {
        const referenced = indexById.get(stepId)
        const referencedBranch = referenced === undefined ? undefined : branches[referenced]
        // A malformed marker on either side is already reported once.
        return branch === null || referencedBranch === null || visible.has(pathKey(referencedBranch))
      },
    }
  })
}
