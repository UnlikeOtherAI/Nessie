import { ApiAppDefinitionSchema, type ApiAppDefinition } from './definition.js'
import { braveSearch } from './definitions/brave-search.js'
import { discord } from './definitions/discord.js'

export {
  API_APP_CATEGORIES,
  ApiAppAuthSchema,
  ApiAppDefinitionSchema,
  ApiAppOperationSchema,
  ApiAppPropertySchema,
  type ApiAppAuth,
  type ApiAppDefinition,
  type ApiAppDefinitionInput,
  type ApiAppOperation,
  type ApiAppProperty,
} from './definition.js'
export { operationInputSchema, operationJsonSchema } from './operation-input.js'

/**
 * Every reviewed definition, parsed when the package loads: one that fails its
 * schema stops the build (`scripts/verify-definitions.mjs`), the tests and
 * every process that imports it, rather than reaching a run.
 */
export const API_APP_DEFINITIONS: readonly ApiAppDefinition[] = Object.freeze(
  [braveSearch, discord].map((definition) => Object.freeze(ApiAppDefinitionSchema.parse(definition))),
)

/** The definition a first-party `api` transport names, or null when Nessie ships none by that slug. */
export const findApiAppDefinition = (slug: string): ApiAppDefinition | null =>
  API_APP_DEFINITIONS.find((definition) => definition.slug === slug) ?? null
