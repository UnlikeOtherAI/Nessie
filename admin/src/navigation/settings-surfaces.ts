import { personalSettingsPath } from './personal-settings-path'
import type { Surface, SurfaceParent } from './page-types'
import {
  toAdmin,
  toConnectedAccounts,
  toOrganizationSecurity,
  toSettings,
  toSettingsSecurity,
  toStatus,
} from './surface-parents'

// Your settings: the pages about the person reading them, opened from the
// avatar menu wherever they are standing. They keep the Admin section id —
// the section names are a wire contract with the native shells, and a sixth
// would be a new tab — but their own root, `/settings`: on a phone that root
// is the Your settings list, and on a wider layout it forwards to Profile.
// No rail item lights here (`nav-items.tsx` → `matchesSettingsRoute`).
//
// Every page one step in is `parent: 'origin'`, as `/alerts` is: Back returns
// to where the person came from, and names the Your settings list only on a
// cold deep link, which is also what a cold start seeds beneath it.
export const createSettingsSurfaces = (settingsRoot: string): Surface[] => [
  {
    contextualList: true,
    depth: 0,
    pattern: /^\/settings$/,
    root: settingsRoot,
    section: 'admin',
    type: 'root',
  },
  {
    // One app this person was asked to connect. It is theirs, so a team without Admin has it too, and
    // Back returns to whatever asked: the required apps, or a developer's machines.
    fillsViewport: true,
    depth: 1,
    identityOf: (match) => `connect-app:${match[1]}`,
    keyScope: () => 'connect-app',
    parent: 'origin',
    parentOf: toConnectedAccounts,
    pattern: /^\/settings\/apps\/([^/]+)$/,
    root: settingsRoot,
    section: 'admin',
    type: 'detail',
  },
  ...createPersonalSettingsDetails(settingsRoot, 'settings'),
]

export const createAdminPersonalSettingsSurfaces = (adminRoot: string): Surface[] =>
  createPersonalSettingsDetails(adminRoot, 'admin')

const PERSONAL_PATTERNS = {
  settings: {
    page: {
      // eslint-disable-next-line max-len -- The navigation totality gate requires a complete regex literal.
      pattern: /^\/settings\/(?:profile|notifications|appearance|status|accounts|google|computers|keys|usage|security|hubspot)$/,
    },
    status: { pattern: /^\/settings\/status\/([^/]+)$/ },
    google: { pattern: /^\/settings\/google\/([^/]+)$/ },
    accounts: { pattern: /^\/settings\/accounts\/([^/]+)$/ },
    programs: { pattern: /^\/settings\/security\/programs\/([^/]+)$/ },
  },
  admin: {
    page: {
      // eslint-disable-next-line max-len -- The navigation totality gate requires a complete regex literal.
      pattern: /^\/admin\/personal\/(?:profile|notifications|appearance|status|accounts|google|computers|keys|usage|security|hubspot)$/,
    },
    status: { pattern: /^\/admin\/personal\/status\/([^/]+)$/ },
    google: { pattern: /^\/admin\/personal\/google\/([^/]+)$/ },
    accounts: { pattern: /^\/admin\/personal\/accounts\/([^/]+)$/ },
    programs: { pattern: /^\/admin\/personal\/security\/programs\/([^/]+)$/ },
  },
}

/** One screen contract, with parents belonging to the chosen sidebar. */
const createPersonalSettingsDetails = (root: string, context: 'settings' | 'admin'): Surface[] => {
  const admin = context === 'admin'
  const patterns = PERSONAL_PATTERNS[context]
  const parent = (value: SurfaceParent): SurfaceParent => ({
    ...value,
    pathname: personalSettingsPath(value.pathname, admin ? '/admin/personal/profile' : '/settings/profile'),
  })
  return [
    {
      fillsViewport: true,
      depth: 1,
      // `tab` is Security's Devices/Programs or Connected accounts' strip (`mail` · `chat` · `tickets` ·
      // `browsers` · `ai` · `apps`) or Your computers' Install · Command line · Computers,
      // `status` Saved keys' Active · Revoked. `code` and `authorize` are
      // Security's: a program's own verification link carries the first, and
      // Nessie's OAuth authorize endpoint sends ChatGPT or Claude's sign-in here
      // with the second; each opens its decision before leaving the address.
      // `connected`, `error` and `provider` are Connected accounts' OAuth
      // return: its notice, on the tab the provider belongs to.
      intent: {
        consume: ['authorize', 'code', 'connected', 'error', 'provider'],
        hash: ['telephoneChallenge'],
        state: ['tab', 'filter', 'status', 'team'],
      },
      parent: admin ? undefined : 'origin',
      parentOf: admin ? toAdmin : toSettings,
      ...patterns.page,
      root,
      section: 'admin',
      type: 'detail',
    },
    {
      // Not `splitInline`: a status is its own route component, so a wide
      // layout pushes it like every other detail screen rather than the list
      // page rendering it in a second column of its own.
      fillsViewport: true,
      depth: 2,
      identityOf: (match) => `status:${match[1]}`,
      keyScope: () => 'status',
      parentOf: () => parent(toStatus()),
      ...patterns.status,
      root,
      section: 'admin',
      type: 'nested',
    },
    {
      fillsViewport: true,
      depth: 2,
      identityOf: (match) => `connection:${match[1]}`,
      keyScope: () => 'connection',
      parentOf: () => parent({ label: 'Google', pathname: '/settings/google' }),
      ...patterns.google,
      root,
      section: 'admin',
      type: 'detail',
    },
    {
      // One account of any kind, addressed `<kind>:<id>` (`mailbox:…`,
      // `comms:…`, `ai-plan:…`), pushed from its tab of Connected accounts; a
      // warm Back pops to that tab, and a cold link falls back to the page.
      fillsViewport: true,
      depth: 2,
      identityOf: (match) => `connection:${match[1]}`,
      keyScope: () => 'connection',
      parentOf: () => parent(toConnectedAccounts()),
      ...patterns.accounts,
      root,
      section: 'admin',
      type: 'detail',
    },
    {
      // One program signed in as you, pushed from Security.
      fillsViewport: true,
      depth: 2,
      identityOf: (match) => `paired-agent:${match[1]}`,
      keyScope: () => 'paired-agent',
      // Admin has one Security page; a person's own credential goes back to its Nessie MCP tab.
      parentOf: () => (admin ? toOrganizationSecurity('programs') : toSettingsSecurity()),
      ...patterns.programs,
      root,
      section: 'admin',
      type: 'detail',
    },
  ]
}
