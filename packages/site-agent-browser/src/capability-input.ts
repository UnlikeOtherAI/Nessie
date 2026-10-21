import { Validator } from '@cfworker/json-schema'

/** JSON Schema validation without dynamic code generation, network schema resolution, or diagnostic payloads. */
export const validateSiteAgentCapabilityInput = (schema: Record<string, unknown>, input: unknown): boolean => {
  try { return new Validator(schema).validate(input).valid } catch { return false }
}
