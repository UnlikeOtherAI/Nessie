import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  nativeShellRecoveryHref,
  resolveTeamSwitchDestination,
  teamSwitchDestination,
  tenantReturnDestination,
} from '../src/lib/tenant-navigation.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const teamUrl = 'https://general.nessie-works.nessie.works'
const canonicalOrigin = 'https://nessie.works'
const portalHost = 'nessie-works.nessie.works'

test('a browser follows the switch to the team host', () => {
  assert.deepEqual(
    teamSwitchDestination({
      canonicalOrigin: null,
      currentHost: 'app.nessie.works',
      currentHostIsTenant: false,
      currentHostServesApp: true,
      inNativeShell: false,
      teamUrl,
    }),
    { kind: 'document', href: `${teamUrl}/channels` },
  )
})

test('a native shell stays on its origin and navigates in-app', () => {
  assert.deepEqual(
    teamSwitchDestination({
      canonicalOrigin: null,
      currentHost: 'app.nessie.works',
      currentHostIsTenant: false,
      currentHostServesApp: true,
      inNativeShell: true,
      teamUrl,
    }),
    { kind: 'in-app', path: '/channels' },
  )
})

test('the same host, no address, or a malformed address navigates in-app', () => {
  for (const [currentHost, url] of [
    ['general.nessie-works.nessie.works', teamUrl],
    ['app.nessie.works', null],
    ['app.nessie.works', 'not a url'],
  ] as const) {
    assert.deepEqual(
      teamSwitchDestination({
        canonicalOrigin: null,
        currentHost,
        currentHostIsTenant: false,
        currentHostServesApp: true,
        inNativeShell: false,
        teamUrl: url,
      }),
      { kind: 'in-app', path: '/channels' },
    )
  }
})

test('a caller with somewhere the person must go lands there in the team, on either kind of move', () => {
  const landingPath = '/admin/billing?billing_region=unset'
  const facts = { canonicalOrigin: null, currentHostIsTenant: false, currentHostServesApp: true, landingPath }
  assert.deepEqual(teamSwitchDestination({ ...facts, currentHost: 'app.nessie.works', inNativeShell: false, teamUrl }),
    { kind: 'document', href: `${teamUrl}${landingPath}` })
  assert.deepEqual(teamSwitchDestination({ ...facts, currentHost: 'app.nessie.works', inNativeShell: true, teamUrl }),
    { kind: 'in-app', path: landingPath })
})

test('an organisation portal never navigates in-app, which would reload the portal', () => {
  const portal = {
    canonicalOrigin,
    currentHost: portalHost,
    currentHostIsTenant: true,
    currentHostServesApp: false,
  }
  // Browser with an address: the team host.
  assert.deepEqual(teamSwitchDestination({ ...portal, inNativeShell: false, teamUrl }), {
    kind: 'document',
    href: `${teamUrl}/channels`,
  })
  // An origin's stored bearer cannot prove which team another origin opens.
  assert.deepEqual(
    teamSwitchDestination({ ...portal, inNativeShell: false, targetTeam: null, teamUrl: null }),
    { kind: 'none' },
  )
  assert.deepEqual(teamSwitchDestination({ ...portal, inNativeShell: true, teamUrl }), {
    kind: 'document', href: `${canonicalOrigin}/channels`,
  })
  // Nothing known at all: stay, rather than a same-host reload.
  assert.deepEqual(
    teamSwitchDestination({
      ...portal,
      canonicalOrigin: null,
      inNativeShell: false,
      teamUrl: null,
    }),
    { kind: 'none' },
  )
})

test('a portal shown after a failed one-team lookup reloads the validated same-host address', () => {
  assert.deepEqual(teamSwitchDestination({
    canonicalOrigin, currentHost: portalHost, currentHostIsTenant: true,
    currentHostServesApp: false, inNativeShell: false,
    teamUrl: `https://${portalHost}`,
  }), { kind: 'document', href: `https://${portalHost}/channels` })
})

test('recovering a verified same-host team preserves the ticket deep link', () => {
  const currentPath = '/projects/project-id/board?task=ticket-id#comment'
  assert.deepEqual(teamSwitchDestination({
    canonicalOrigin, currentHost: portalHost, currentHostIsTenant: true,
    currentHostServesApp: false, inNativeShell: false,
    currentPath, teamUrl: `https://${portalHost}`,
  }), { kind: 'document', href: `https://${portalHost}${currentPath}` })
  assert.deepEqual(teamSwitchDestination({
    canonicalOrigin, currentHost: portalHost, currentHostIsTenant: true,
    currentHostServesApp: false, inNativeShell: false,
    currentPath: '//untrusted.example/', teamUrl: `https://${portalHost}`,
  }), { kind: 'document', href: `https://${portalHost}/channels` })
})

test('a native shell does not look up the team address', async () => {
  let asked = 0
  const fetchTeamUrl = async () => {
    asked += 1
    return teamUrl
  }
  const facts = {
    canonicalOrigin: null,
    currentHost: 'app.nessie.works',
    currentHostIsTenant: false,
    currentHostServesApp: true,
  }

  assert.deepEqual(await resolveTeamSwitchDestination({ ...facts, fetchTeamUrl, inNativeShell: true }), {
    kind: 'in-app',
    path: '/channels',
  })
  assert.equal(asked, 0)

  assert.deepEqual(await resolveTeamSwitchDestination({ ...facts, fetchTeamUrl, inNativeShell: false }), {
    kind: 'document',
    href: `${teamUrl}/channels`,
  })
  assert.equal(asked, 1)
})

test('a stored tenant return is followed in a browser and dropped in a native shell', () => {
  const target = `${teamUrl}/channels/abc`
  assert.equal(tenantReturnDestination({ inNativeShell: false, target }), target)
  assert.equal(tenantReturnDestination({ inNativeShell: true, target }), null)
  assert.equal(tenantReturnDestination({ inNativeShell: false, target: null }), null)
})

test('a native shell on a tenant host goes back to the canonical origin', () => {
  const shell = { canonicalOrigin, inNativeShell: true }
  assert.equal(
    nativeShellRecoveryHref({ ...shell, currentUrl: `${teamUrl}/channels/abc?x=1#m`, hostKind: 'team' }),
    `${canonicalOrigin}/channels/abc?x=1#m`,
  )
  // The portal's own root has no route to keep.
  assert.equal(
    nativeShellRecoveryHref({ ...shell, currentUrl: `https://${portalHost}/`, hostKind: 'organisation' }),
    `${canonicalOrigin}/channels`,
  )
  // An organisation's address is its only team's for some people, so a route
  // on it is a real one and is kept, exactly as on a team host.
  assert.equal(
    nativeShellRecoveryHref({
      ...shell,
      currentUrl: `https://${portalHost}/design/channels/abc?x=1#m`,
      hostKind: 'organisation',
    }),
    `${canonicalOrigin}/channels/abc?x=1#m`,
  )
})

test('recovery leaves browsers, ordinary hosts and the canonical origin alone', () => {
  const facts = { canonicalOrigin, currentUrl: `${teamUrl}/channels`, hostKind: 'team' as const }
  assert.equal(nativeShellRecoveryHref({ ...facts, inNativeShell: false }), null)
  assert.equal(nativeShellRecoveryHref({ ...facts, hostKind: null, inNativeShell: true }), null)
  assert.equal(nativeShellRecoveryHref({ ...facts, canonicalOrigin: null, inNativeShell: true }), null)
  assert.equal(
    nativeShellRecoveryHref({ ...facts, currentUrl: `${canonicalOrigin}/channels`, inNativeShell: true }),
    null,
  )
})

test('TenantHostGate sends a native shell off a tenant host through the shared policy', () => {
  const gate = readSource('../src/layouts/tenant/TenantHostGate.tsx')
  assert.match(gate, /nativeShellRecoveryHref\(\{/)
  assert.match(gate, /inNativeShell: isNativeShell\(\)/)
  assert.match(gate, /if \(recoveryHref\) depart\(recoveryHref, \{ replace: true \}\)/)
  assert.match(gate, /if \(!token \|\| !me\) \{ switched\.current = null; return \}/)
  assert.match(gate, /if \(recoveryHref \|\| !team\) return/)
})

// The components must route through the shared decision. Each test below fails
// if its entry point goes back to navigating on its own.
const assertUsesTeamSwitchDestination = (source: string, departures: number) => {
  assert.match(source, /resolveTeamSwitchDestination\(\{/)
  assert.match(source, /inNativeShell: isNativeShell\(\)/)
  assert.match(source,
    /prepareTenantDocumentNavigation\(destination\.href, readCurrentToken\(\), sessionAuth\)/)
  // A team's address is another document, and the document leaves through the
  // entry stage (providers/EntryStageProvider.tsx), which keeps the waiting card up
  // until it has gone. The guarded departures are the only document navigations.
  assert.match(source, /const depart = useEntryDeparture\(\)/)
  const guarded = 'await prepareTenantDocumentNavigation(destination.href, readCurrentToken(), sessionAuth)'
  assert.ok(source.includes(`depart(${guarded}`) || source.includes('depart(href)'))
  assert.equal(source.match(/\bdepart\(/g)?.length, departures)
  assert.doesNotMatch(source, /window\.location\.(?:assign|replace)\(|window\.location\.href =/)
}

test('every in-app switch lands through the one hook', () => {
  const hook = readSource('../src/providers/useTeamSwitchNavigation.ts')
  assertUsesTeamSwitchDestination(hook, 1)
  assert.match(hook, /currentHostServesApp: true/)
  assert.match(hook, /currentHostIsTenant: Boolean\(tenantHost\?\.kind\)/)

  // Accepting an invitation and creating a team used to navigate in-app and
  // stay on whatever tenant host they were on, which is the same defect the
  // rail picker had. All three now land the same way.
  for (const path of [
    '../src/facades/team/invitations.ts',
    '../src/facades/team/provisioning.ts',
  ]) {
    const source = readSource(path)
    assert.match(source, /useTeamSwitchNavigation\(\)/, path)
    assert.doesNotMatch(source, /navigate\('\/channels'/, path)
  }

  // The switcher's selection (useTeamSelect) keeps a router navigation for
  // local sessions, which have no tenant address and cannot be on a tenant
  // host. Every UOA arrival — the ordinary switch, the one recovery that finds
  // the switch already landed, and a switch to another signed-in account that
  // is already on the team — goes through its one `land`, and `land` is the hook.
  const select = readSource('../src/layouts/admin-shell/useTeamSelect.ts')
  assert.match(select, /useTeamSwitchNavigation\(\)/)
  assert.equal(select.match(/\blandInTeam\s*\(\s*team\.teamId\b/g)?.length, 1)
  // Awaiting a disposition assignment and returning the helper's promise
  // are the same owning path; argument lists may also carry a lifetime guard.
  assert.equal(select.match(/\bland\s*\(\s*team\b/g)?.length, 3)
})

test('OrgPortal leaves the portal host through the shared policy', () => {
  const portal = readSource('../src/layouts/tenant/OrgPortal.tsx')
  // The switch's own verified handoff from the organisation's root, or the
  // resolved address everywhere else.
  assertUsesTeamSwitchDestination(portal, 2)
  assert.match(portal, /depart\(tenantHandoffNavigation\(handoffUrl\)\)/)
  // The pick is owned above the appearance boundary, like the switcher's.
  assert.match(portal, /isCurrent: isAttemptCurrent, failure, fail \} = useSharedTeamOpening\(\)/)
  assert.match(portal, /currentHostServesApp: false/)
  assert.match(portal, /canonicalOrigin: signInOrigin/)
  assert.match(portal, /currentHostIsTenant: true/)
  // The address is asked for as the session the switch produced. The render's
  // own client is bound to the previous team and refuses to run after the
  // switch, which read as "no address" and sent every pick to the canonical
  // origin (seen on production, 2026-10-06).
  assert.match(portal,
    new RegExp(
      /fetchTeamHostUrl\(\s*createSessionAuthClient\(readCurrentToken\(\), sessionAuth\), /.source
      + /team\.teamId, \{ throwOnError: true \}/.source,
    ))
  assert.doesNotMatch(portal, /useApiClient/)
})

test('TenantReturnHandoff never follows a tenant return in a native shell', () => {
  const handoff = readSource('../src/layouts/tenant/TenantReturnHandoff.tsx')
  assert.match(handoff, /tenantReturnDestination\(\{\s*inNativeShell: isNativeShell\(\)/)
  assert.match(handoff, /if \(!target\) \{ forgetTenantReturn\(\); return \}/)
  assert.match(handoff, /prepareTenantDocumentNavigation\(target, readCurrentToken\(\), sessionAuth\)/)
  assert.equal(handoff.match(/\bdepart\(/g)?.length, 1)
  assert.match(handoff, /if \(target && isCurrent\(\)\) depart\(target\)/)
  assert.doesNotMatch(handoff, /window\.location\.(?:assign|replace)\(/)
})

/**
 * The defect this section pins, in the words of the person who hit it: "I just
 * switched from KiloMayo to UnlikeOtherAI, and I'm still on the KiloMayo URL."
 *
 * A team host serves the app, so a switch to a team with no address of its own
 * used to route in-app and stay put — leaving `general.kilomayo.nessie.works`
 * displaying a different organisation's channels, and the next load of that
 * address switching the session back. Teams with no address are not exotic:
 * `/api/hosts/address` is a `/domain/*` read scoped to this deployment's UOA
 * client domain, so every organisation founded on another product's domain has
 * one, and its hostname has no certificate to land on either.
 */
test('a team host never keeps a team that is not its own', () => {
  const onTeamHost = {
    canonicalOrigin,
    currentHost: 'general.kilomayo.nessie.works',
    currentHostIsTenant: true,
    currentHostServesApp: true,
    inNativeShell: false,
  }
  // No address for the team being switched to: leave for the canonical origin,
  // which serves every team — including the ones with no address of their own.
  assert.deepEqual(
    teamSwitchDestination({ ...onTeamHost, teamUrl: null }),
    { kind: 'document', href: `${canonicalOrigin}/` },
  )
  // Another team's address: follow it, unchanged.
  assert.deepEqual(
    teamSwitchDestination({ ...onTeamHost, teamUrl }),
    { kind: 'document', href: `${teamUrl}/channels` },
  )
  // This host IS the team's address: the URL is already right, so route.
  assert.deepEqual(
    teamSwitchDestination({ ...onTeamHost, teamUrl: 'https://general.kilomayo.nessie.works' }),
    { kind: 'in-app', path: '/channels' },
  )
  // No verified destination: never render another team under this address.
  assert.deepEqual(
    teamSwitchDestination({ ...onTeamHost, canonicalOrigin: null, teamUrl: null }),
    { kind: 'none' },
  )
})

/**
 * A sole team lives at its organisation's address, which then serves the app
 * (docs/standards/team-hosts.md, "An organisation's address"). The policy
 * needs no case of its own for that: the address `/api/hosts/address` hands
 * back is the host the page is already on.
 */
test('an organisation address that is its own team keeps it, and gives up any other', () => {
  const onOrgAsTeam = {
    canonicalOrigin,
    currentHost: portalHost,
    currentHostIsTenant: true,
    currentHostServesApp: true,
    inNativeShell: false,
  }
  assert.deepEqual(
    teamSwitchDestination({ ...onOrgAsTeam, teamUrl: `https://${portalHost}` }),
    { kind: 'in-app', path: '/channels' },
  )
  assert.deepEqual(teamSwitchDestination({ ...onOrgAsTeam, teamUrl }), {
    kind: 'document',
    href: `${teamUrl}/channels`,
  })
  assert.deepEqual(teamSwitchDestination({ ...onOrgAsTeam, teamUrl: null }), {
    kind: 'document',
    href: `${canonicalOrigin}/`,
  })
})

test('the host gate asks which team an organisation address opens, as it does for a team address', () => {
  const gate = readSource('../src/layouts/tenant/TenantHostGate.tsx')
  // Beside /api/auth/me, as soon as a bearer worth sending exists — never
  // after it, which made the two reads serial on every cold load.
  assert.match(gate, new RegExp(String.raw`useTenantTeam\(\s*Boolean\(token && accessTokenTiming\(token\) `
    + String.raw`!== 'expired' && data\?\.kind\),\s*me\?\.user\.id \?\? null,`))
  assert.doesNotMatch(gate, /sessionState === 'authenticated' && Boolean\(me\)/)
  // The portal is drawn only when the decision says so; everything else on a
  // tenant host is the door, a refusal, the wait or the app.
  assert.match(gate, /if \(render === 'portal' && data\?\.kind === 'organisation'\)/)
  assert.match(gate, /if \(data\?\.kind\) \{/)
})

test('shared browser entry returns to the homepage when a team has no address', () => {
  assert.deepEqual(
    teamSwitchDestination({
      canonicalOrigin,
      currentHost: 'app.nessie.works',
      currentHostIsTenant: false,
      currentHostServesApp: true,
      inNativeShell: false,
      teamUrl: null,
    }),
    { kind: 'document', href: `${canonicalOrigin}/` },
  )
})

/**
 * WHEN the app may mount on a team address is enumerated in
 * `tenant-host-render.test.ts`. This pins only that the gate still reports the
 * switch's outcome into that decision instead of swallowing it, which is how
 * the failure became invisible in the first place.
 */
test('a team host reports the outcome of its switch', () => {
  const gate = readSource('../src/layouts/tenant/TenantHostGate.tsx')
  assert.match(gate, /setSwitchState\('switching'\)/)
  assert.match(gate, /setSwitchState\('failed'\)/)
  assert.match(gate, /tenantHostRender\(\{[\s\S]*?switchState,/)
  assert.doesNotMatch(gate, /\.catch\(\(\) => undefined\)/)
})
