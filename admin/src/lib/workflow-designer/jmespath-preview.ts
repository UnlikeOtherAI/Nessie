/**
 * §5 shape awareness, client side: the tree-path → JMESPath compiler behind
 * the field picker, and the live preview evaluator.
 *
 * The preview deliberately runs the SAME jmespath.js the worker's evaluator
 * runs (@nessie/team-admin workflow-jmespath.ts), in-process: a draft
 * expression the designer shows as green compiles and evaluates identically
 * at run time. The server-side envelope caps (4 KiB expression, 1 MiB
 * input, 256 KiB output) are mirrored here so the designer never previews
 * something the save-time compiler would reject.
 */
import { search as jmespathSearch } from 'jmespath'
import i18n from '../../i18n/i18n'

export const WORKFLOW_JMESPATH_EXPRESSION_MAX_BYTES = 4 * 1024

export type WorkflowJmespathPreview =
  | { kind: 'empty' }
  | { kind: 'error'; message: string }
  | { kind: 'no-sample' }
  | { kind: 'value'; value: unknown }

/** Evaluate a draft expression against a persisted step sample. */
export const previewWorkflowJmespath = (
  expression: string,
  sample: unknown,
): WorkflowJmespathPreview => {
  const trimmed = expression.trim()
  if (!trimmed) {
    return { kind: 'empty' }
  }
  if (new Blob([trimmed]).size > WORKFLOW_JMESPATH_EXPRESSION_MAX_BYTES) {
    return {
      kind: 'error',
      message: i18n.t('expressionTooLong', {
        ns: 'workflows', limit: WORKFLOW_JMESPATH_EXPRESSION_MAX_BYTES,
      }),
    }
  }
  if (sample === undefined) {
    return { kind: 'no-sample' }
  }
  try {
    const value = jmespathSearch(sample, trimmed)
    return { kind: 'value', value: value === undefined ? null : value }
  } catch {
    return {
      kind: 'error',
      message: i18n.t('invalidExpression', { ns: 'workflows' }),
    }
  }
}

export type WorkflowSampleTreeNode = {
  /** Present on leaves and collapsible nodes alike — the expression for THIS node. */
  expression: string
  key: string
  children?: WorkflowSampleTreeNode[]
  preview: string
  value: unknown
}

type WorkflowSampleContext = {
  document: unknown
  outputs: Record<string, unknown>
  relative: boolean
}

/** Samples store only completed outputs. Rebuild the worker's steps document
 * from the current path, or narrow it to an exact upstream output binding.
 * A run input or a computed source cannot be inferred from step samples. */
export const workflowSampleContext = (
  outputs: Record<string, unknown>,
  source?: unknown,
): WorkflowSampleContext | null => {
  if (source === undefined || source === '') {
    const steps = Object.fromEntries(Object.entries(outputs).map(([id, output]) => [id, { output }]))
    return { document: { steps }, outputs, relative: false }
  }
  if (typeof source !== 'string') return null
  const token = source.trim()
  if (!token.startsWith('{{') || !token.endsWith('}}')) return null
  const [root, id, scope, ...path] = token.slice(2, -2).trim().split('.')
  if (root !== 'steps' || !id || scope !== 'output' || !Object.hasOwn(outputs, id)) return null
  let value = outputs[id]
  for (const key of path) {
    if (Array.isArray(value)) {
      if (!/^\d+$/.test(key) || Number(key) >= value.length) return null
      value = value[Number(key)]
    } else {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return null
      value = (value as Record<string, unknown>)[key]
    }
  }
  return { document: value, outputs: { [id]: value }, relative: true }
}

const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** One tree path segment → JMESPath: bare identifier, quoted key, or index. */
const formatPathSegment = (segment: string | number, first: boolean): string => {
  if (typeof segment === 'number') {
    return `[${segment}]`
  }
  if (IDENTIFIER_PATTERN.test(segment)) {
    return first ? segment : `.${segment}`
  }
  const quoted = `"${segment.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  return first ? quoted : `.${quoted}`
}

export const treePathToJmespath = (path: Array<string | number>): string =>
  path.map((segment, index) => formatPathSegment(segment, index === 0)).join('')

const MAX_TREE_CHILDREN = 40
const MAX_TREE_DEPTH = 6

const previewOf = (value: unknown): string => {
  if (value === null || value === undefined) {
    return 'null'
  }
  if (typeof value === 'string') {
    return value.length > 48 ? `"${value.slice(0, 48)}…"` : JSON.stringify(value)
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  if (Array.isArray(value)) {
    return `[${value.length}]`
  }
  return '{…}'
}

const buildTree = (
  value: unknown,
  key: string,
  path: Array<string | number>,
  depth: number,
): WorkflowSampleTreeNode => {
  const node: WorkflowSampleTreeNode = {
    expression: treePathToJmespath(path) || '@',
    key,
    preview: previewOf(value),
    value,
  }
  if (depth >= MAX_TREE_DEPTH) {
    return node
  }
  if (Array.isArray(value)) {
    node.children = value
      .slice(0, MAX_TREE_CHILDREN)
      .map((entry, index) => buildTree(entry, `[${index}]`, [...path, index], depth + 1))
    return node
  }
  if (value && typeof value === 'object') {
    node.children = Object.entries(value as Record<string, unknown>)
      .slice(0, MAX_TREE_CHILDREN)
      .map(([childKey, entry]) => buildTree(entry, childKey, [...path, childKey], depth + 1))
  }
  return node
}

/** The expandable tree the inspector renders for one upstream step's sample. */
export const buildWorkflowSampleTree = (
  rootKey: string,
  sample: unknown,
  relative = false,
): WorkflowSampleTreeNode => buildTree(sample, rootKey, relative ? [] : ['steps', rootKey, 'output'], 0)
