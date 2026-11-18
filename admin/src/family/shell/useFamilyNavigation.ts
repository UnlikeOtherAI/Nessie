import { useCallback } from 'react'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import type { NavigationItem } from '../../navigation/nav-items'
import { useSectionFeatures } from '../../providers/useSectionFeatures'

/** The phone tab bar's direct destinations; the rest are in More. */
export const FAMILY_PHONE_TABS = 4

/**
 * The family's navigation items, split for the rail, the phone tab bar and
 * its More sheet. The items are the same list the native tab bridge
 * publishes, so web and native agree on what the person may open.
 */
export const useFamilyNavigation = () => {
  const { items } = useSectionFeatures()
  const navigation = usePhoneNavigation()
  const open = useOpenRoute()
  // A section is selected through the shared tab ledger: reselecting the
  // active one returns to its root, and switching follows the same
  // pop/replace/push rules as the work tab bar and the native tabs.
  const select = useCallback((item: NavigationItem) => {
    if (navigation) navigation.selectTab(item.to)
    else open(item.to)
  }, [navigation, open])
  return {
    picture: items.find((item) => item.id === 'family-me'),
    rail: items.filter((item) => item.id !== 'family-me'),
    tabs: items.slice(0, FAMILY_PHONE_TABS),
    more: items.slice(FAMILY_PHONE_TABS),
    select,
  }
}
