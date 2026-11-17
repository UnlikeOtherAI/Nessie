import { EntryCardActions } from '../../components/primitives/EntryCard'
import type { TenantOrganisation } from '../../facades/team/tenant-host'
import { TenantBrandFrame, TenantEntrySignIn } from './tenant-brand'

/**
 * What a team's address shows somebody who is not signed in.
 *
 * Without this the app fell through to the product's own marketing page, so a
 * customer's team address advertised Nessie to their people instead of letting
 * them in. On a tenant hostname the tenant is the brand. It is also the only
 * sign-in screen they see: its button opens the provider, not the product's
 * own sign-in screen with a second button on it.
 *
 * It names the organisation and address on the shared sign-in template. The team's name
 * is deliberately absent: `/api/hosts/team` is authenticated precisely so that
 * a guessable address cannot confirm which team sits behind it, and rendering
 * the name here for an anonymous visitor would give that away by the back door.
 * The hostname is already on their screen — they typed it — so repeating it
 * discloses nothing.
 */
export const TeamHostSignIn = ({
  organisation,
  signInOrigin,
}: {
  organisation: TenantOrganisation
  signInOrigin: string | null
}) => (
  <TenantBrandFrame organisation={organisation}>
    <EntryCardActions>
      <TenantEntrySignIn organisation={organisation} signInOrigin={signInOrigin} />
    </EntryCardActions>
  </TenantBrandFrame>
)
