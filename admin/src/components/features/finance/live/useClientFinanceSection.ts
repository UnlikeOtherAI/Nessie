import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useRedirect } from '../../../../navigation/redirect'
import { useFinanceClientAdmission } from '../../../../facades/finance-clients/hooks'

/** Reciprocal tabs use the server pilot predicate before any Finance source mounts. */
export const useClientFinanceSection = () => {
  const admission = useFinanceClientAdmission()
  const location = useLocation()
  const redirect = useRedirect()
  const [notice, setNotice] = useState(false)
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (admission.enabled || params.get('section') !== 'finance') return
    params.delete('section')
    setNotice(true)
    redirect({ pathname: location.pathname, search: params.size ? '?' + params : '' }, { state: location.state })
  }, [admission.enabled, location.pathname, location.search, location.state, redirect])
  return { ...admission, notice }
}
