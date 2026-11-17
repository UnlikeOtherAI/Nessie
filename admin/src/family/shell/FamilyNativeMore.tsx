import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { FamilyMoreSheet } from './FamilyMoreSheet'
import { useFamilyNavigation } from './useFamilyNavigation'

/**
 * A native phone app draws its own tab bar from the published family tabs and
 * adds its own More past the fourth. Its More button calls the same hook the
 * work shell answers (`__nessieToggleTabMenu`, docs/navigation/native-shell.md),
 * and in a family it opens the family's More sheet.
 */
export const FamilyNativeMore = () => {
  const { pathname } = useLocation()
  const { more, select } = useFamilyNavigation()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const target = window as Window & { __nessieToggleTabMenu?: () => void }
    target.__nessieToggleTabMenu = () => setOpen((current) => !current)
    return () => { delete target.__nessieToggleTabMenu }
  }, [])
  return (
    <FamilyMoreSheet items={more} onClose={() => setOpen(false)} onSelect={select} open={open} pathname={pathname} />
  )
}
