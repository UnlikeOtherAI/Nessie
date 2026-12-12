/**
 * The one capture path for channel identities lives in `@nessie/team-admin`,
 * where the intake that calls it lives (contact-identities/identity-model.md
 * §2); the API reaches it through this module.
 */
export {
  resolveContactIdentity,
  type ResolvedContactIdentity,
  type SenderFacts,
} from '@nessie/team-admin'
