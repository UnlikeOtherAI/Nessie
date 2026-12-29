import { useLocation } from 'react-router-dom'
import { RedirectRoute } from './RedirectRoute'

// Links copied from Team → Overrides used the US spelling. Keep their tab,
// fragment and history state while returning to the normal gated profile.
export const OrganizationPageRedirect = () => {
  const { hash, search } = useLocation()
  return <RedirectRoute to={{ pathname: '/admin/organisation', hash, search }} />
}
