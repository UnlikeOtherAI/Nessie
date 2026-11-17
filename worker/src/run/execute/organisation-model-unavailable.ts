import { AGENT_MODEL_TIER_ERROR_CODES, type ModelResidency } from '@nessie/schemas'

/**
 * The reason a run on the organisation's models did not start: its team's
 * place has no model on this installation, or none of its levels is offered.
 * Persisted on the run's terminal notice (`metadata.organisationModelUnavailable`), so a surface can say what
 * happened and who repairs it without parsing the text.
 */
export type OrganisationModelUnavailableReason = {
  code: typeof AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL
  residency: ModelResidency
  /** The team whose place answered; null when the organisation's did. */
  teamId: string | null
}

/** The places as people read them, in the words Admin › AI models uses. */
const PLACE_NAMES: Record<ModelResidency, string> = {
  eu: 'European Union only',
  global: 'Anywhere',
  us: 'United States only',
}

export const organisationModelUnavailableReason = (
  input: { residency: ModelResidency; teamId: string | null },
): OrganisationModelUnavailableReason => ({
  code: AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL,
  residency: input.residency,
  teamId: input.teamId,
})

/**
 * The terminal notice: what is missing, for which place, and the two people
 * who can fix it. The budget gate wraps it ("… — this request was not run.").
 */
export const organisationModelUnavailableNotice = (reason: OrganisationModelUnavailableReason): string =>
  `No AI models are set up for ${PLACE_NAMES[reason.residency]}, where this team's models run. `
  + 'An owner or admin can choose another place in [AI models](/admin/models), '
  + 'or whoever runs Nessie can set a model for it'
