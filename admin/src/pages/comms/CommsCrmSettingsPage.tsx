import { useEffect } from 'react'
import { useRedirect } from '../../navigation/redirect'

/** Bookmarked storage settings now open the ordinary DeepCRM connection surface. */
export const CommsCrmSettingsPage = () => {
  const redirect = useRedirect()
  useEffect(() => { redirect('/admin/apps/deep-crm') }, [redirect])
  return null
}
