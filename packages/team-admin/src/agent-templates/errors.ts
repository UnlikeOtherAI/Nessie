/**
 * A template read or write refused, with its status
 * (docs/standards/agent-templates.md). Everything here is a platform
 * superuser's: anybody else is told there is nothing to find.
 */
const STATUS_BY_CODE = {
  AGENT_TEMPLATE_CHANGED: 409,
  AGENT_TEMPLATE_INVALID: 400,
  AGENT_TEMPLATE_NOT_CHECKED: 409,
  AGENT_TEMPLATE_NOT_FOUND: 404,
  AGENT_TEMPLATE_PUBLISHED: 409,
  SUPERUSER_REQUIRED: 403,
} as const

export type AgentTemplateErrorCode = keyof typeof STATUS_BY_CODE

export class AgentTemplateError extends Error {
  override readonly name = 'AgentTemplateError'
  readonly statusCode: number

  constructor(public readonly code: AgentTemplateErrorCode, message: string,
    public readonly problems: readonly string[] = []) {
    super(message)
    this.statusCode = STATUS_BY_CODE[code]
  }
}
