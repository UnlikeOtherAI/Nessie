import { ApiAppDefinitionSchema, type ApiAppDefinition } from './definition.js'
import { bamboohr } from './definitions/bamboohr.js'
import { braveSearch } from './definitions/brave-search.js'
import { discord } from './definitions/discord.js'
import { freshdesk } from './definitions/freshdesk.js'
import { googleAds } from './definitions/google-ads.js'
import { linkedin } from './definitions/linkedin.js'
import { mailchimp } from './definitions/mailchimp.js'
import { quickbooksOnline } from './definitions/quickbooks-online.js'
import { shopify } from './definitions/shopify.js'
import { square } from './definitions/square.js'
import { telegram } from './definitions/telegram.js'
import { twilio } from './definitions/twilio.js'
import { vercel } from './definitions/vercel.js'
import { whatsappBusiness } from './definitions/whatsapp-business.js'
import { woocommerce } from './definitions/woocommerce.js'
import { wordpress } from './definitions/wordpress.js'
import { zendesk } from './definitions/zendesk.js'

export {
  API_APP_CATEGORIES,
  ApiAppDefinitionSchema,
  ApiAppOperationSchema,
  type ApiAppDefinition,
  type ApiAppDefinitionInput,
  type ApiAppOperation,
  pathPlaceholders,
} from './definition.js'
export { ApiAppAuthSchema, credentialHeaderName, OAUTH_FLOW_PARAMETERS, type ApiAppAuth } from './auth.js'
export {
  ApiAppPropertySchema,
  bodyPathOf,
  queryNameOf,
  type ApiAppItem,
  type ApiAppNestedItem,
  type ApiAppObjectField,
  type ApiAppScalarField,
  type ApiAppProperty,
  type ApiAppPropertyInput,
  type ApiAppScalarItem,
  type FixedBodyValue,
} from './property.js'
export { operationInputSchema, operationJsonSchema } from './operation-input.js'

/**
 * Every reviewed definition, parsed when the package loads: one that fails its
 * schema stops the build (`scripts/verify-definitions.mjs`), the tests and
 * every process that imports it, rather than reaching a run.
 */
export const API_APP_DEFINITIONS: readonly ApiAppDefinition[] = Object.freeze(
  [
    braveSearch, discord, freshdesk, zendesk, telegram, wordpress, woocommerce, shopify, square, quickbooksOnline,
    mailchimp, vercel, bamboohr, linkedin, twilio, whatsappBusiness, googleAds,
  ]
    .map((definition) => Object.freeze(ApiAppDefinitionSchema.parse(definition))),
)

/** The definition a first-party `api` transport names, or null when Nessie ships none by that slug. */
export const findApiAppDefinition = (slug: string): ApiAppDefinition | null =>
  API_APP_DEFINITIONS.find((definition) => definition.slug === slug) ?? null
