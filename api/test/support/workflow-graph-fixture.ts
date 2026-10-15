import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { validateWorkflowGraphSteps, WorkflowTemplateValidationError } from '../../src/services/workflow-validation.js'

export const graphWithSteps = (steps: Array<{
  // Any shape: the validator, not the type, is what refuses a malformed one.
  branch?: unknown
  id: string
  input?: Record<string, unknown>
  type: string
  when?: string
}>) => ({
  steps: steps.map((step) => ({ title: step.id, ...step })),
})

export const issues = async (
  prisma: PrismaClient,
  organizationId: string,
  graph: ReturnType<typeof graphWithSteps>,
  actorUserId = randomUUID(),
  role: 'member' | 'owner' = 'member',
  teamId?: string,
): Promise<string[]> => {
  try {
    await validateWorkflowGraphSteps(prisma, {
      actionContext: { requestId: `workflow-validation-${role}` },
      actor: { actorId: actorUserId, actorType: 'user', roles: [role] },
      tenant: { organizationId, ...(teamId ? { teamId } : {}) },
    } as AuthorizedActionContext, graph as Parameters<typeof validateWorkflowGraphSteps>[2])
    return []
  } catch (error) {
    assert.ok(error instanceof WorkflowTemplateValidationError)
    return error.issues
  }
}

// The classifier step and the paths that leave it
// (docs/standards/workflow-classifier.md). Steps that need no lookup — a
// state read or write — stand in for the work on each path.
export const work = (id: string, branch?: unknown, input: Record<string, unknown> = {}) => ({
  ...(branch === undefined ? {} : { branch }),
  id,
  input: { key: id, toolName: 'state_get', ...input },
  type: 'tool',
})

export const triage = (input: Record<string, unknown> = {}, branch?: unknown) => ({
  ...(branch === undefined ? {} : { branch }),
  id: 'triage',
  input: {
    instructions: 'Co zákazník potřebuje? / What does the customer need? (i kdyz pise s chybami)',
    kind: 'choice',
    options: [
      { description: 'Chce vrátit peníze', id: 'refund', label: 'Vrácení peněz' },
      { description: 'アプリの不具合', id: 'bug', label: '不具合' },
      { description: 'Anything else', id: 'other', label: 'Other' },
    ],
    source: '{{ steps.fetch.output }}',
    ...input,
  },
  type: 'classify',
})

