import { readSpecialistTeamRef } from '@nessie/schemas'
import { SavedSpecialistTeam } from '../../shared/SpecialistTeamDiagram'

/** Stored messages contain only a protected reference, never baked-in labels. */
export const SpecialistTeamMessage = ({ metadata }: { metadata: unknown }) => {
  const reference = readSpecialistTeamRef(metadata)
  return reference ? <SavedSpecialistTeam rootAgentId={reference.rootAgentId} revision={reference.revision} /> : null
}
