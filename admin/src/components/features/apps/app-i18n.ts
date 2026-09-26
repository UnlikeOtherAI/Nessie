import type { AppCategory } from '@nessie/schemas'

import { appText } from '../../../i18n/apps'

export { appText }

const CATEGORY_KEYS: Record<AppCategory, string> = {
  communication: 'communication',
  development: 'development',
  productivity: 'productivity',
  crm_sales: 'crmSales',
  project_management: 'projectManagement',
  customer_support: 'customerSupport',
  data_databases: 'dataDatabases',
  analytics: 'analytics',
  finance: 'finance',
  marketing: 'marketing',
  files_documents: 'filesDocuments',
  ai_search: 'aiSearch',
  infrastructure: 'infrastructure',
  commerce: 'commerce',
  other: 'other',
}

export const appCategoryText = (category: AppCategory): string =>
  appText(`category.${CATEGORY_KEYS[category]}`)
