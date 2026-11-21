import { useCommsEndpoints } from '../../../facades/comms/hooks'
import { ComposerSignature } from '../email-signatures/ComposerSignature'

/**
 * The company signature an email from one of the team's Clients email
 * accounts leaves with, for a surface that knows the account but not its
 * mailbox — the Outbox and an outreach batch.
 */
export const CommsEndpointSignature = ({ address, endpointId }: { address: string; endpointId: string }) => {
  const endpoints = useCommsEndpoints()
  const mailbox = endpoints.data?.endpoints.find((endpoint) => endpoint.id === endpointId)?.mailboxConnectionId
  return <ComposerSignature accountId={mailbox ? `mailbox:${mailbox}` : null} address={address} />
}
