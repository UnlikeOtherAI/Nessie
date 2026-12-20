import { ApiClientError } from '@nessie/client-core'

import i18n from '../../i18n/i18n'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { DEFAULT_WORKFLOW_NAME } from './constants'
import { classifierConfigProblems } from './classifier'
import {
  buildWorkflowGraph,
  buildWorkflowTriggers,
  WorkflowCanvasStructureError,
  type WorkflowPreservedStep,
} from './graph-serialization'
import { previewWorkflowJmespath } from './jmespath-preview'
import type { WorkflowCanvasNode, WorkflowConnection } from './types'

export type WorkflowValidationIssue = {
  message: string
  nodeId?: string
}

const readTrimmedString = (config: Record<string, unknown>, key: string): string =>
  typeof config[key] === 'string' ? config[key].trim() : ''

/**
 * Client-side save validation for canvas steps that the server will reject.
 * Returns the first blocking issue along with the owning node id so manual
 * actions (Create workflow, Save, Test run) can both show an alert banner and
 * select the offending step in the inspector.
 */
export const validateWorkflowCanvasNodes = (input: {
  nodes: WorkflowCanvasNode[]
  preservedSteps?: WorkflowPreservedStep[]
  selectedNodeConfigError?: string | null
  selectedNodeId?: string | null
}): WorkflowValidationIssue | null => {
  if (input.selectedNodeConfigError) {
    return {
      message: input.selectedNodeConfigError,
      ...(input.selectedNodeId ? { nodeId: input.selectedNodeId } : {}),
    }
  }

  const executableNodes = input.nodes.filter((node) => node.type !== 'trigger')
  const preservedCount = input.preservedSteps?.length ?? 0
  if (executableNodes.length === 0 && preservedCount === 0) {
    return { message: i18n.t('testRunNeedsStep', { ns: 'workflows' }) }
  }

  for (const node of executableNodes) {
    const config = node.config ?? {}
    if (node.type === 'transform') {
      const expression = readTrimmedString(config, 'expression')
      if (!expression) {
        return {
          message: `${node.label}: ${i18n.t('expressionRequired', { ns: 'workflows' })}`,
          nodeId: node.id,
        }
      }
      const preview = previewWorkflowJmespath(expression, {})
      if (preview.kind === 'error') {
        return {
          message: `${node.label}: ${preview.message}`,
          nodeId: node.id,
        }
      }
    }

    if (node.type === 'classifier') {
      const [problem] = classifierConfigProblems(config)
      if (problem) {
        return {
          message: `${node.label}: ${i18n.t(`classify.problem.${problem}`, { ns: 'workflows' })}`,
          nodeId: node.id,
        }
      }
    }
  }

  return null
}

/**
 * Turn any workflow save error (structure error, server-side validation error,
 * or transport failure) into a concrete message for the designer alert banner.
 */
export const extractWorkflowSaveError = (error: unknown, fallback: string): string => {
  if (error instanceof WorkflowCanvasStructureError) {
    return error.message
  }
  const code = (error as { code?: string } | null)?.code
  if (
    code === 'WORKFLOW_TEMPLATE_INVALID'
    && error instanceof Error
    && error.message.trim().length > 0
  ) {
    return error.message.trim()
  }
  if (error instanceof ApiClientError && error.status === 400) {
    const details = error.details as
      | { fieldErrors?: Record<string, string[] | undefined>; formErrors?: string[] }
      | undefined
    const detailMessages = [
      ...(details?.formErrors ?? []),
      ...Object.values(details?.fieldErrors ?? {}).flatMap((entries) => entries ?? []),
    ].filter((entry) => typeof entry === 'string' && entry.trim().length > 0)
    if (detailMessages.length > 0) {
      return detailMessages.join(' ')
    }
    if (error.message.trim().length > 0 && error.message !== 'Invalid request payload') {
      return error.message.trim()
    }
  }
  // Saving a template is owner/admin-only on the server (`requireWorkflowAdmin`),
  // which answers 403 FORBIDDEN. Say what is needed rather than the generic "no
  // permission" line. Another 403 (revoked access, a policy) keeps its own message.
  if (error instanceof ApiClientError && error.status === 403 && error.code === 'FORBIDDEN') {
    return i18n.t('adminAccessRequired', { ns: 'common' })
  }
  return formErrorMessage(error, fallback)
}

/** Validate nodes and serialize the workflow save payload, throwing WorkflowCanvasStructureError on invalid state. */
export const buildValidatedWorkflowPayload = (input: {
  connections: WorkflowConnection[]
  loadedStepOrder: string[]
  nodes: WorkflowCanvasNode[]
  preservedSteps: WorkflowPreservedStep[]
  selectedNodeConfigError?: string | null
  selectedNodeId?: string | null
  workflowName: string
}) => {
  const issue = validateWorkflowCanvasNodes(input)
  if (issue) {
    throw new WorkflowCanvasStructureError(issue.message, issue.nodeId)
  }
  return {
    graph: buildWorkflowGraph(input.nodes, input.connections, input.preservedSteps, input.loadedStepOrder),
    name: input.workflowName.trim() === DEFAULT_WORKFLOW_NAME
      ? i18n.t('untitledWorkflow', { ns: 'workflows' })
      : input.workflowName.trim(),
    triggers: buildWorkflowTriggers(input.nodes, input.connections),
  }
}
