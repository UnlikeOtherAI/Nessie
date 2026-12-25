import { createInstance, type TFunction } from 'i18next'
import { isValidElement } from 'react'
import { GoogleGMark } from '../../../../components/shared/GoogleProductIcon'
import {
  isNamedIcon, type SidebarMenuModel, type SidebarMenuRow,
} from '../../../../components/shared/sidebar-menu/model'
import { adminNavViewer } from '../../../../layouts/admin-shell/admin-menu/admin-nav-viewer'
import { buildAdminMenuModel } from '../../../../layouts/admin-shell/admin-menu/buildAdminMenuModel'
import { buildSettingsMenuModel } from '../../../../layouts/admin-shell/admin-menu/buildSettingsMenuModel'
import type { MenuColumn, MenuEntry } from '../../../../lib/interface/catalogue.generated'
import type { AdminMenuFacts, AdminMenusModule, AdminMenuWords } from './contract'

const NOTHING: AdminMenuFacts = { billing: null, organisation: false, teamDanger: false, failedRuns: 0 }
const FAILED_RUNS = '/api/v1/workflows/workflow-runs?status=failed&countOnly=true'

/** The server's "not yours" or "not here", which is an answer. Anything else is a read that did not happen. */
const isRefusal = (error: unknown): boolean => typeof error === 'object' && error !== null
  && 'status' in error && (error.status === 403 || error.status === 404)

const field = (answer: unknown, name: string): unknown =>
  typeof answer === 'object' && answer !== null ? (answer as Readonly<Record<string, unknown>>)[name] : undefined

/** The reads behind `useAdminNavViewer` and the badge of `AdminSidebarNav`. */
const read: AdminMenusModule['read'] = async (get, { me }, previous = NOTHING) => {
  let answered = false
  let failure: unknown
  const ask = async <Fact>(request: Promise<unknown>, take: (answer: unknown) => Fact, refused: Fact,
    kept: Fact): Promise<Fact> => {
    try {
      const fact = take(await request)
      answered = true
      return fact
    } catch (error) {
      if (isRefusal(error)) {
        answered = true
        return refused
      }
      failure ??= error
      return kept
    }
  }
  const { teamId } = me.context
  const [billing, organisation, teamDanger, failedRuns] = await Promise.all([
    ask<AdminMenuFacts['billing']>(get('/api/v1/billing-platform/billing/capability'), answer => ({
      manage: field(answer, 'canManageBilling') === true, usage: field(answer, 'canReadTeamUsage') === true,
    }), null, previous.billing),
    ask(get('/api/v1/identity/organizations/current'),
      answer => field(field(answer, 'administration'), 'status') === 'allowed', false, previous.organisation),
    me.auth.providerType === 'uoa' && teamId
      ? ask(get(`/api/v1/identity/teams/${encodeURIComponent(teamId)}/archive/access`),
        answer => field(answer, 'visible') === true, false, previous.teamDanger)
      : false,
    get.total
      ? ask(get.total(FAILED_RUNS), answer => typeof answer === 'number' ? answer : 0, 0, previous.failedRuns)
      : 0,
  ])
  if (!answered) throw failure
  return { billing, organisation, teamDanger, failedRuns }
}

let worded: { locale: string; words: AdminMenuWords; t: TFunction<'shell'> } | null = null

/** The lists are drawn before the hosted controllers and their languages load, so they have words of their own. */
const translate = (locale: string, words: AdminMenuWords): TFunction<'shell'> => {
  if (worded?.locale === locale && worded.words === words) return worded.t
  const i18n = createInstance()
  // Nothing is fetched, so the words are there when this returns.
  void i18n.init({
    lng: locale, fallbackLng: false, load: 'currentOnly', ns: ['shell'], defaultNS: 'shell', initAsync: false,
    interpolation: { escapeValue: false }, resources: { [locale]: { shell: words } },
  })
  const t = i18n.getFixedT(locale, 'shell')
  worded = { locale, words, t }
  return t
}

const pathOf = (address: string | null): string => address?.split(/[?#]/, 1)[0] ?? ''

/** The entry `SidebarMenuRow.tsx` binds for a link, with the command the app's own lists use. */
const entryOf = (row: SidebarMenuRow, address: string): MenuEntry => ({
  id: row.id,
  kind: 'row',
  depth: 0,
  title: row.label,
  ...(isNamedIcon(row.leading) ? { icon: row.leading.icon } : {}),
  // A brand's mark is drawn there and named here.
  ...(isValidElement(row.leading) && row.leading.type === GoogleGMark ? { mark: 'google' } : {}),
  ...(row.badge && row.badge.count > 0 ? { badge: String(row.badge.count), badgeLabel: row.badge.label } : {}),
  ...(row.selection === 'current' ? { selected: true } : {}),
  commands: [{ id: `open:${address}`, label: row.ariaLabel ?? row.label, role: 'select',
    disabled: row.disabled === true }],
})

/** Both lists are plain links. The name of the list is the title of its bar, so its header is not a row. */
const columnOf = ({ id, label, groups }: SidebarMenuModel): MenuColumn => ({
  id,
  label,
  entries: groups.flatMap(group => (group.items.items ?? []).flatMap(item =>
    item.kind === 'row' && item.to !== undefined ? [entryOf(item, item.to)] : [])),
})

const menus: AdminMenusModule = {
  read,
  // "Full refresh" reloads the web page and its cached files. There is no page here, so it is not offered.
  admin: (facts = NOTHING, { me, locale, current }, words) => columnOf(buildAdminMenuModel({
    failedWorkflowRuns: facts.failedRuns,
    pathname: pathOf(current),
    t: translate(locale, words),
    viewer: adminNavViewer(me, {
      billingAvailable: facts.billing !== null,
      canManageBilling: facts.billing?.manage === true,
      canReadTeamUsage: facts.billing?.usage === true,
      canManageOrganization: facts.organisation,
      canSeeTeamDanger: facts.teamDanger,
    }),
  })),
  settings: ({ me, locale, current }, words) => columnOf(buildSettingsMenuModel({
    pathname: pathOf(current),
    t: translate(locale, words),
    // No row depends on billing: usage is in Admin.
    viewer: { billingAvailable: false, guest: me.context.standing === 'guest', isSuperAdmin: me.user.superAdmin },
  })),
}

export default menus
