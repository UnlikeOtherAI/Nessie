import { AGENT_MODEL_TIER_ERROR_CODES, type ModelResidency } from '@nessie/schemas'

/**
 * The reason a run on the organisation's models did not start: its team's
 * residency has no model on this installation. Persisted on the run's terminal
 * notice (`metadata.organisationModelUnavailable`), so a surface can say what
 * happened and who repairs it without parsing the text.
 */
export type OrganisationModelUnavailableReason = {
  code: typeof AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL
  residency: ModelResidency
  /** The team whose residency answered; null when the organisation's did. */
  teamId: string | null
}

const RESIDENCY_WORDS: Record<ModelResidency, string> = {
  eu: 'in the European Union',
  eu_us: 'in the European Union and the United States',
  global: 'anywhere',
}

export const organisationModelUnavailableReason = (
  input: { residency: ModelResidency; teamId: string | null },
): OrganisationModelUnavailableReason => ({
  code: AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL,
  residency: input.residency,
  teamId: input.teamId,
})

/** The terminal notice: what is missing and the two people who can fix it. */
export const organisationModelUnavailableNotice = (reason: OrganisationModelUnavailableReason): string =>
  `No AI model is set up for models that run ${RESIDENCY_WORDS[reason.residency]}, which is where this team's `
  + 'models may run. An owner or admin can change where models run in [AI models](/admin/models), '
  + 'or whoever runs Nessie can set a model for it'
