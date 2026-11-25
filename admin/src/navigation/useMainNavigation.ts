import type { SectionDestination } from '../lib/interface/catalogue.generated'
import { useNavLabel } from './useNavLabel'
import { useSectionFeatures } from '../providers/useSectionFeatures'

/** The same local destination describes the rail, phone tabs and native publication.
 * Icons, selection and the navigation ledger remain presentation capabilities. */
export const useMainNavigation = () => {
  const { items } = useSectionFeatures()
  const label = useNavLabel()
  return items.map(item => ({
    ...item,
    destination: {
      id: item.id, section: item.section ?? item.id,
      title: label(item.id, item.label), path: item.to,
    } satisfies SectionDestination,
  }))
}
