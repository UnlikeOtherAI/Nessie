import { useEffect } from 'react'
import { useRedirect } from '../../navigation/redirect'

/** Standard person and company relationships are available without profile setup. */
export const CommsProfileModelPage = () => {
  const redirect = useRedirect()
  useEffect(() => { redirect('/comms/customers') }, [redirect])
  return null
}
