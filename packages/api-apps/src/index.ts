import { ApiAppDefinitionSchema, type ApiAppDefinition } from './definition.js'
import { braveSearch } from './definitions/brave-search.js'
import { discord } from './definitions/discord.js'
import { freshdesk } from './definitions/freshdesk.js'
import { telegram } from './definitions/telegram.js'
import { zendesk } from './definitions/zendesk.js'

export {
  API_APP_CATEGORIES,
  ApiAppDefinitionSchema,
  ApiAppOperationSchema,
  type ApiAppDefinition,
  type ApiAppDefinitionInput,
  type ApiAppOperation,
} from './definition.js'
export { ApiAppAuthSchema, credentialHeaderName, type ApiAppAuth } from './auth.js'
export { ApiAppPropertySchema, bodyPathOf, type ApiAppItem, type ApiAppProperty } from './property.js'
export { operationInputSchema, operationJsonSchema } from './operation-input.js'

/**
 * Every reviewed definition, parsed when the package loads: one that fails its
 * schema stops the build (`scripts/verify-definitions.mjs`), the tests and
 * every process that imports it, rather than reaching a run.
 */
export const API_APP_DEFINITIONS: readonly ApiAppDefinition[] = Object.freeze(
  [braveSearch, discord, freshdesk, zendesk, telegram]
    .map((definition) => Object.freeze(ApiAppDefinitionSchema.parse(definition))),
)

/** The definition a first-party `api` transport names, or null when Nessie ships none by that slug. */
export const findApiAppDefinition = (slug: string): ApiAppDefinition | null =>
  API_APP_DEFINITIONS.find((definition) => definition.slug === slug) ?? null
