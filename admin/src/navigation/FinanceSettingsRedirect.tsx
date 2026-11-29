import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { financeSettingsPath, type FinanceSettingsTab } from './finance-settings-paths'
import { useRedirect } from './redirect'

export function FinanceSettingsRedirect({ section, add }: { section: FinanceSettingsTab; add?: string }) {
  const { search, state } = useLocation()
  const redirect = useRedirect()
  useEffect(() => {
    const params = new URLSearchParams(search)
    if (add) params.set('add', add)
    redirect(financeSettingsPath(section, params.toString()), { state })
  }, [add, redirect, search, section, state])
  return null
}
