import { useSectionFeatures } from '../../providers/useSectionFeatures'

/** Decorate the resolved navigation without changing its order or destinations. */
export const useMainNavigation = () => {
  return useSectionFeatures().items
}
