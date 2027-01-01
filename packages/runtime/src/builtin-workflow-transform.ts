import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const WORKFLOW_TRANSFORM_PREVIEW: BuiltinToolDefinition = {
  id: 'workflow_transform_preview',
  category: 'workflows',
  summary: 'Test a workflow JMESPath transform against sample JSON.',
  label: 'Workflow Transform Preview',
  description:
    'Evaluate a workflow JMESPath expression against a sample JSON document and return the result. ' +
    'Use it to author and check a `transform` step mapping (or an inline `jmespath:` value) before saving ' +
    'the graph — the same compiler and security envelope the designer and the worker use.',
  parameters: {
    type: 'object',
    properties: {
      expression: {
        type: 'string',
        description: 'The JMESPath expression to evaluate',
      },
      sampleJson: {
        description: 'The sample document to evaluate against (JSON value or JSON string)',
      },
    },
    required: ['expression', 'sampleJson'],
  },
  safe: true,
}
