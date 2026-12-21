import {
  collectWorkflowTaintedRefs,
  parseWorkflowBindingTemplate,
  redactWorkflowSecretValues,
  type WorkflowBindingScope,
  type WorkflowBindingTemplate,
} from '@nessie/team-admin'
import { listWorkflowStepRuns } from '../run/workflows.js'
import { evaluateWorkflowJmespathAtSink } from './workflow-transform.js'

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export const resolveBoundValue = (bindings: unknown, key: unknown): unknown => {
  if (typeof key !== 'string' || key.length === 0) {
    return undefined
  }
  const record = asObject(bindings)
  return record[key]
}

type WorkflowStepSnapshot = {
  input: unknown
  output: unknown
  status: string
}

export type WorkflowBindingContext = {
  /** W0: refs the workflow's own bindings marked secret. Never leave a sink. */
  taintedRefs?: ReadonlySet<string>
  live?: Partial<Record<'ticket' | 'current' | 'run' | 'trigger', unknown>>
  workflowBindings: unknown
  workflowConfig: unknown
  workflowInput: unknown
  stepSnapshots: Record<string, WorkflowStepSnapshot>
}

export const buildWorkflowBindingContext = (input: {
  stepSnapshots: Record<string, WorkflowStepSnapshot>
  live?: Partial<Record<'ticket' | 'current' | 'run' | 'trigger', unknown>>
  workflowBindings: unknown
  workflowConfig: unknown
  workflowInput: unknown
}): WorkflowBindingContext => ({
  ...input,
  taintedRefs: collectWorkflowTaintedRefs(input.workflowBindings),
})

const getPathValue = (value: unknown, path: string[]): unknown => {
  let current: unknown = value
  for (const segment of path) {
    if (current === null || current === undefined) {
      return undefined
    }

    if (Array.isArray(current)) {
      const index = Number.parseInt(segment, 10)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return undefined
      }
      current = current[index]
      continue
    }

    if (typeof current !== 'object') {
      return undefined
    }

    if (!Object.hasOwn(current, segment)) return undefined
    current = (current as Record<string, unknown>)[segment]
  }

  return current
}

const resolveWorkflowBindingScope = (
  reference: WorkflowBindingScope,
  context: WorkflowBindingContext & { taintedRefs: ReadonlySet<string> },
): unknown => {
  if (reference.kind === 'live') {
    return redactWorkflowSecretValues(
      getPathValue(context.live?.[reference.scope], reference.path),
      context.taintedRefs)
  }
  if (reference.kind === 'workflow') {
    const source =
      reference.scope === 'config'
        ? context.workflowConfig
        : reference.scope === 'bindings'
          ? context.workflowBindings
          : context.workflowInput
    // W0 sink 2/3: a tainted ref reached through workflow.* never reaches the
    // rendered message body or the transform context.
    return redactWorkflowSecretValues(getPathValue(source, reference.path), context.taintedRefs)
  }

  const stepSnapshot = context.stepSnapshots[reference.stepId]
  if (!stepSnapshot) {
    return undefined
  }
  if (reference.scope === 'input') {
    return redactWorkflowSecretValues(
      getPathValue(stepSnapshot.input, reference.path),
      context.taintedRefs,
    )
  }
  if (reference.scope === 'output') {
    return redactWorkflowSecretValues(
      getPathValue(stepSnapshot.output, reference.path),
      context.taintedRefs,
    )
  }
  return stepSnapshot.status
}



const stringifyWorkflowBindingValue = (value: unknown): string => {
  if (value === null || value === undefined) {
    return ''
  }
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return JSON.stringify(value)
}

export const stripWorkflowDesignerConfig = (
  value: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== 'workflowDesigner'),
  )

const formatBindingExpression = (segments: string[]): string => segments.join('.')

// W16: the `when:` document is the same redacted scope the binding resolver
// uses — bindings/config/input plus the previous steps' snapshots. W17's
// inline `jmespath:` form evaluates against the same document, so an inline
// expression and a `when:` guard see identical data.
export const buildWorkflowWhenDocument = (
  context: WorkflowBindingContext & { taintedRefs: ReadonlySet<string> },
): Record<string, unknown> => ({
  ...context.live,
  steps: Object.fromEntries(
    Object.entries(context.stepSnapshots).map(([stepId, snapshot]) => [
      stepId,
      { input: snapshot.input, output: snapshot.output, status: snapshot.status },
    ]),
  ),
  workflow: {
    bindings: context.workflowBindings,
    config: context.workflowConfig,
    input: context.workflowInput,
  },
})

// W17: the one added branch in input resolution — `jmespath:<expr>` runs
// through the same evaluator as the transform step, at sink scope (redacted
// in, redacted out). The prefix check happens after binding-token expansion
// too: `jmespath:{{ … }}` would slip past a literal startsWith. Compiled at
// save time, so a failure here is a data-dependent run-time error.
const isJmespathPrefixed = (value: string): boolean => value.startsWith('jmespath:')

const resolveWorkflowTemplateString = async (
  value: string,
  context: WorkflowBindingContext & { taintedRefs: ReadonlySet<string> },
): Promise<unknown> => {
  // Same grammar as save-time validation (W9): invalid syntax here means the
  // template was authored before the validator existed or bypassed it.
  // A `jmespath:` string is JMESPath source, not binding syntax, so the
  // binding grammar does not apply to it — its own compiler runs at save
  // time. (The prefix check runs again after token expansion, covering the
  // `jmespath:{{ … }}` shape.)
  const prefixed = isJmespathPrefixed(value)
  const template: WorkflowBindingTemplate = parseWorkflowBindingTemplate(value)
  if (prefixed) {
    // JMESPath source: no binding expansion; the loop below is skipped.
  } else if (template.kind === 'literal') {
    return value
  } else if (template.kind === 'invalid') {
    throw new Error(`WORKFLOW_BINDING_INVALID:${template.error}`)
  }

  if (!prefixed && template.kind === 'exact') {
    const resolved = resolveWorkflowBindingScope(template.token.reference, context)
    if (resolved === undefined) {
      throw new Error(
        `WORKFLOW_BINDING_NOT_FOUND:${formatBindingExpression(template.token.segments)}`,
      )
    }
    return resolved
  }

  // Expand against the source positions once. Inserted text is data, even
  // when it contains a token, a replacement pattern or a JMESPath prefix.
  let resolved_value = ''
  let offset = 0
  for (const token of template.kind === 'mixed' ? template.tokens : []) {
    const resolved = resolveWorkflowBindingScope(token.reference, context)
    if (resolved === undefined) {
      throw new Error(
        `WORKFLOW_BINDING_NOT_FOUND:${formatBindingExpression(token.segments)}`,
      )
    }
    const index = value.indexOf(token.raw, offset)
    resolved_value += value.slice(offset, index) + stringifyWorkflowBindingValue(resolved)
    offset = index + token.raw.length
  }

  resolved_value += value.slice(offset)
  if (prefixed || !context.live && isJmespathPrefixed(resolved_value)) {
    const expression = resolved_value.slice('jmespath:'.length)
    // The document is the same redacted scope the `when:` guard and the
    // transform default-source form see.
    const evaluated = await evaluateWorkflowJmespathAtSink(
      expression,
      buildWorkflowWhenDocument(context),
      context.taintedRefs,
    )
    if (!evaluated.ok) {
      throw new Error(`WORKFLOW_JMESPATH_INVALID:${evaluated.error}`)
    }
    return evaluated.value
  }

  return resolved_value
}

export const resolveWorkflowStepInput = (
  value: unknown,
  context: WorkflowBindingContext,
): Promise<unknown> => {
  // Taint is derived lazily so unit callers can pass the pre-W0 context shape;
  // production builds the context through buildWorkflowBindingContext, which
  // always supplies the set.
  const taintedRefs =
    context.taintedRefs ?? collectWorkflowTaintedRefs(context.workflowBindings)
  const derived = { ...context, taintedRefs }
  return resolveWorkflowStepInputInner(value, derived)
}

const resolveWorkflowStepInputInner = async (
  value: unknown,
  context: WorkflowBindingContext & { taintedRefs: ReadonlySet<string> },
): Promise<unknown> => {
  if (typeof value === 'string') {
    return resolveWorkflowTemplateString(value, context)
  }
  if (Array.isArray(value)) {
    return Promise.all(value.map((entry) => resolveWorkflowStepInputInner(entry, context)))
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      await Promise.all(
        Object.entries(value as Record<string, unknown>).map(async ([key, entry]) => [
          key,
          await resolveWorkflowStepInputInner(entry, context),
        ] as const),
      ),
    )
  }
  return value
}

export const buildWorkflowStepSnapshots = (
  stepRuns: Awaited<ReturnType<typeof listWorkflowStepRuns>>,
): Record<string, WorkflowStepSnapshot> =>
  Object.fromEntries(
    stepRuns.map((stepRun) => [
      stepRun.stepKey,
      {
        input: stepRun.input,
        output: stepRun.output,
        status: stepRun.status,
      },
    ]),
  )

export const buildAgentTaskBody = (
  stepInput: Record<string, unknown>,
  workflowInput: unknown,
  taintedRefs: ReadonlySet<string>,
): string => {
  // W0: the prompt is a sink. A pre-boundary persisted step input can still
  // carry a ref verbatim; redact before the body reaches the agent.
  const publicStepInput = stripWorkflowDesignerConfig(
    redactWorkflowSecretValues(stepInput, taintedRefs) as Record<string, unknown>,
  )
  const prompt = typeof publicStepInput['prompt'] === 'string' ? publicStepInput['prompt'].trim() : ''
  if (prompt) {
    return prompt
  }

  return JSON.stringify(
    {
      step: publicStepInput,
      workflowInput: redactWorkflowSecretValues(workflowInput, taintedRefs),
    },
    null,
    2,
  )
}
