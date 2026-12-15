import { useTranslation } from 'react-i18next'
import { useProductSurfaces } from '../../../facades/integrations/useProductSurfaces'
import { EmptyState } from '../../shared/EmptyState'
import { KnowledgePane } from './KnowledgePane'
import { productDocumentsViewComponents } from './product-documents-registry'

// Generic host for product `documents_section` surfaces selected in the
// Knowledge sidebar. Renders the concrete product view once a slice registers
// it in product-documents-registry; until then a placeholder proves the
// selection + mount are wired and gated on live activation.
export const ProductDocumentsView = ({ view }: { view: string }) => {
  const { t } = useTranslation('knowledgeContent')
  const { documentsSections } = useProductSurfaces()
  const surface = documentsSections.find((section) => section.view === view)
  const Component = productDocumentsViewComponents[view]

  if (Component) {
    return <Component view={view} />
  }

  const label = surface?.label ?? t('productView')
  return (
    <KnowledgePane screen title={label}>
      <div className="mx-auto max-w-md px-6 py-16">
        <EmptyState>{surface
          ? t('productViewForProduct', { label, product: surface.productName })
          : t('productViewPlaceholder', { label })}</EmptyState>
      </div>
    </KnowledgePane>
  )
}
