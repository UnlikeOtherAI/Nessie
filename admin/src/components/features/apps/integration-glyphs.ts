import { CONNECTOR_ACCOUNT_IDS, type IntegrationSlug } from '@nessie/schemas'
import type { BrandMarkName } from '../../../lib/brand-marks'
import type { IconName } from '../../primitives/icons'

/**
 * What stands for each integrated service wherever its name does: the Integrations tier's cards on the web,
 * and the rows the native Apps screens draw from the same controllers. Free of React and of the icon library,
 * so it can be read as data.
 */

// A service with no mark of its own in the icon set (Linear) is drawn by what it is for.
export const INTEGRATION_GLYPHS: Record<
  IntegrationSlug, { kind: 'brand'; name: BrandMarkName } | { kind: 'icon'; name: IconName }
> = {
  'cloud-browser': { kind: 'icon', name: 'globe' },
  'google-analytics': { kind: 'icon', name: 'telemetry' },
  odoo: { kind: 'icon', name: 'organisation' },
  'deep-water': { kind: 'icon', name: 'search' },
  github: { kind: 'brand', name: 'github' },
  'google-workspace': { kind: 'brand', name: 'google' },
  jira: { kind: 'brand', name: 'jira' },
  linear: { kind: 'icon', name: 'checklist' },
  'local-ai': { kind: 'icon', name: 'aiModels' },
  memory: { kind: 'icon', name: 'brain' },
  'microsoft-365': { kind: 'brand', name: 'microsoft' },
  slack: { kind: 'brand', name: 'slack' },
  trello: { kind: 'brand', name: 'trello' },
}

/** The marks two connectors bring themselves, served by Nessie and read with the session. */
export const CONNECTOR_ICONS: Partial<Record<IntegrationSlug, string>> = {
  odoo: `/api/v1/integrations/apps/${CONNECTOR_ACCOUNT_IDS['odoo']}/icon`,
  'google-analytics': `/api/v1/integrations/apps/${CONNECTOR_ACCOUNT_IDS['google-analytics']}/icon`,
}
