/**
 * The controlled icon vocabulary for stat cards.
 *
 * A widget stores only a schema-owned identifier. The mapping to a registered
 * icon stays here, which keeps external configuration from selecting an icon
 * package, class name, SVG path, or arbitrary markup.
 */

import type { DashboardMetricIcon as DashboardMetricIconId } from '@nessie/schemas'
import { Icon, type IconName } from '../../primitives/icons'

const ICONS: Record<DashboardMetricIconId, IconName> = {
  chart: 'telemetry',
  users: 'users',
  revenue: 'credits',
  cart: 'shoppingBasket',
  clock: 'clock',
  server: 'server',
  database: 'database',
  bolt: 'zap',
  check: 'circleCheck',
  warning: 'triangleAlert',
}

export const DASHBOARD_METRIC_ICON_LABEL_KEYS: Record<DashboardMetricIconId, string> = {
  chart: 'icon_chart', users: 'icon_users', revenue: 'icon_revenue', cart: 'icon_cart',
  clock: 'icon_clock', server: 'icon_server', database: 'icon_database', bolt: 'icon_bolt',
  check: 'icon_check', warning: 'icon_warning',
}

export const DashboardMetricIcon = ({
  icon,
  className,
}: {
  icon: DashboardMetricIconId
  className?: string
}) => (
  <Icon className={className} name={ICONS[icon]} size="md" />
)
