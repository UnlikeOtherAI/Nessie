/**
 * Source-level guarantees for the Automatic team access tab.
 *
 * `MembersRosterPanel` is the one component behind People at both organisation
 * and team scope, so the tab is added there rather than forked. These cases
 * pin the four wiring details that adding a fourth tab to an existing strip is
 * easy to get wrong, and which would each be a live defect:
 *
 *  - the roster query must not fire on the new tab,
 *  - "Send invitation" must not render on it,
 *  - a roster error must not blank the rules panel,
 *  - the pagination footer must not sit under it.
 *
 * They are read from source rather than rendered because the panel's data comes
 * from three facades behind a provider tree; the assertions here are about
 * wiring, and the rendered behaviour is covered by the Playwright pass.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { catalogText } from './support/localization-assertions.js'

const read = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
    .replaceAll('\r\n', '\n')

const rosterPanel = read('../src/components/features/settings/MembersRosterPanel.tsx')
const rulesPanel = read('../src/components/features/settings/AutomaticMembershipRulesPanel.tsx')
const invitationDialog = read('../src/components/features/settings/MemberInvitationDialog.tsx')
const domainRow = read('../src/components/features/settings/AutomaticMembershipDomainRow.tsx')
const reconcileStatus = read(
  '../src/components/features/settings/AutomaticMembershipReconcileStatus.tsx',
)

test('the tab lives in the one shared roster panel, not a second component', () => {
  assert.match(rosterPanel, /'automatic'/)
  assert.match(rosterPanel, /label: 'automaticMembership\.title', value: 'automatic'/)
  assert.match(rosterPanel, /<AutomaticMembershipRulesPanel/)
  assert.match(rosterPanel, /highlightedRuleId=\{searchParams\.get\('automaticMembershipRule'\)\}/)
})

test('the rules panel is parameterised by scope, serving both surfaces', () => {
  assert.match(rulesPanel, /highlightedRuleId\?: string \| null/)
  assert.match(rulesPanel, /scope: AutomaticMembershipScope/)
  assert.match(rulesPanel, /useAutomaticMembership\(scope, true, teamId\)/)
})

test('the tab shows the organisation’s rules to its administrators and the working team’s to the team’s', () => {
  // One tab, no choice of whose rules: whoever administers the organisation
  // manages its rules there, and a team's administrator the team's own — and
  // the panel's read, toggle and repair all name the team it was handed.
  assert.match(rosterPanel, /scope=\{organisation \? 'organization' : 'team'\}/)
  assert.match(rosterPanel, /teamId=\{organisation \? undefined : team\?\.id\}/)
  assert.match(rulesPanel, /useSetTeamAutomaticMembership\(teamId\)/)
  assert.match(rulesPanel, /useReauthorizeAutomaticMembershipRule\(scope, teamId\)/)
  assert.doesNotMatch(rosterPanel, /rulesReachThisRoster|ROSTER_LIST_VALUES/)
  assert.match(rosterPanel, /useTabParam\('tab', tabValues,/)
})

test('invitations and automatic access stay reachable without a team roster', () => {
  // An organisation-wide team has no roster of its own, so the panel is handed
  // no team. Whoever administers the organisation must still reach its
  // invitations and its rules: both tabs are valid whatever the team, the
  // Pending pill is always drawn, and the Automatic pill does not ask for a team.
  const alwaysValid = /\['organisation' as const\] : \[\]\),\n    'pending',\n    'automatic',\n/
  assert.match(rosterPanel, alwaysValid)
  assert.match(rosterPanel, /\.\.\.\(team \? \[MEMBERS_TAB\] : \[ORGANISATION_TAB\]\),\n    PENDING_TAB,/)
  assert.doesNotMatch(rosterPanel, /canSeeAutomatic = Boolean\(team\)/)
  assert.match(rosterPanel, /\(organisation && tab === 'pending'\) \? 'organization' : 'team'/)
})

test('the rules panel is not gated on the roster query', () => {
  // The roster read DOES run on this tab — it carries UOA's live verdict on
  // what this person may do, which is what decides whether the tab exists at
  // all. What must not happen is the rules panel depending on it: `current` is
  // null here, so no QueryState wraps the panel and no footer pages an empty
  // list.
  assert.match(rosterPanel, /const list: RosterList \| null = people \? status : tab === 'pending' \? 'pending' : null/)
  assert.match(rosterPanel, /const current = list === null \? null/)
  assert.match(rosterPanel, /const permissions = \(current \?\? roster\)\.query\.data/)
})

test('the tab is hidden unless the flag is on and the caller may administer', () => {
  assert.match(rosterPanel, /me\?\.features\?\.automaticMembership === true/)
  assert.match(rosterPanel, /organisation \|\| permissions\?\.addMember === true \|\| tab === 'automatic'/)
  assert.match(rosterPanel, /\.\.\.\(canSeeAutomatic \? \[AUTOMATIC_TAB\] : \[\]\)/)
})

test('Send invitation does not render on the Automatic team access tab', () => {
  assert.match(
    rosterPanel,
    // `list` is null on that tab; the team's guests have an invitation of their own.
    /const canInvite = permissions\?\.addMember === true && \(list !== null \|\| guestsTab\)/,
  )
})

test('a roster error cannot blank the rules panel', () => {
  // The rules panel is rendered before, and outside, the roster's QueryState.
  const panelIndex = rosterPanel.indexOf('<AutomaticMembershipRulesPanel')
  const queryStateIndex = rosterPanel.indexOf('<QueryState')
  assert.ok(panelIndex > 0 && queryStateIndex > 0)
  assert.ok(
    panelIndex < queryStateIndex,
    'the automatic branch must short-circuit before the roster QueryState',
  )
})

test('the pagination footer never renders under the rules panel', () => {
  assert.match(rosterPanel, /footer=\{current \? <PaginationFooter/)
  assert.match(rosterPanel, /const current = list === null \? null/)
})

test('the rules panel renders Sections, never a nested SettingsPanel', () => {
  assert.doesNotMatch(
    rulesPanel,
    /<SettingsPanel/,
    'a bordered box never sits inside a bordered box (docs/standards/design-system.md)',
  )
  assert.match(rulesPanel, /<Section/)
})

test('the copy never suggests a domain authenticates anybody', () => {
  const forbidden = [/auto-?login/i, /domain login/i, /trusted domain/i, /signs? you in/i]
  for (const pattern of forbidden) {
    assert.doesNotMatch(rulesPanel, pattern)
    assert.doesNotMatch(domainRow, pattern)
  }
  assert.match(rulesPanel, /automaticMembership\.lede/)
  assert.match(catalogText('settings', 'automaticMembership.lede'), /verifies who someone is/)
})

test('the tab label is the agreed wording', () => {
  assert.match(rosterPanel, /Automatic team access/)
  assert.match(rulesPanel, /Automatic team access after sign-in/)
})

test('the member status choices stay as adjacent taps on narrow screens', () => {
  assert.match(rosterPanel, /collapse="never"/)
  // The strip shares its row with the "Show inactive" switch, which drops beneath it when the row is too narrow.
  assert.match(rosterPanel, /flex flex-wrap items-center justify-between/)
  assert.match(rosterPanel, /touchTarget/)
  assert.match(rosterPanel, /compactLabel: 'members\.pending'/)
  assert.doesNotMatch(rosterPanel, /<DataTable/)
})

test('narrowing and pausing say plainly that nobody is removed', () => {
  assert.match(rulesPanel, /automaticMembership\.(turnOffHelp|pausedOrganization)/)
  assert.match(catalogText('settings', 'automaticMembership.turnOffHelp'), /Nobody is removed/)
  assert.match(catalogText('settings', 'automaticMembership.pausedNotice'), /nobody has been removed/)
  assert.match(catalogText('settings', 'automaticMembership.pausedNotice'), /keep it/)
})

test('the invitation dialog carries the in-context doorway', () => {
  assert.match(invitationDialog, /members\.invite\.setupAutomatic/)
  assert.match(invitationDialog, /updated\.set\('tab', 'automatic'\)/)
})

test('reconciliation shows counters, never a list of matching people', () => {
  assert.match(reconcileStatus, /role="status"/)
  assert.match(reconcileStatus, /aria-live="polite"/)
  assert.match(reconcileStatus, /automaticMembership\.runSummary/)
  assert.match(catalogText('settings', 'automaticMembership.runSummary'), /Checked: .*matched: .*added:/)
  assert.doesNotMatch(reconcileStatus, /\.email|displayName|uoaSub/)
})

test('a rule that lost its authorization offers the remedy, not a bare error', () => {
  assert.match(domainRow, /needs_reauthorization/)
  assert.match(domainRow, /automaticMembership\.reauthorizeTeam/)
  assert.match(catalogText('settings', 'automaticMembership.reauthorizeTeam'), /Re-authorize/)
  assert.match(catalogText('settings', 'automaticMembership.reauthorizationNeeded'), /Nobody has lost access/)
})

test('an automatic-access alert selects its exact reauthorization control', () => {
  assert.match(domainRow, /data-alert-target=\{rule\.id === highlightedRuleId \? 'true' : undefined\}/)
  assert.match(domainRow, /scrollIntoView\(\{ behavior: 'smooth', block: 'center' \}\)/)
})

test('status is conveyed by text, not colour alone', () => {
  assert.match(domainRow, /automaticMembership\.domainStatuses\.\$\{domain\.status\}/)
  assert.match(reconcileStatus, /automaticMembership\.runStatuses\.\$\{run\.status\}/)
})

test('the team picker is a labelled fieldset of checkboxes', () => {
  const picker = read('../src/components/features/settings/AutomaticMembershipTeamPicker.tsx')
  assert.match(picker, /<fieldset/)
  assert.match(picker, /<legend/)
  assert.match(picker, /<Checkbox/)
  assert.doesNotMatch(picker, /<Switch/, 'a checkbox picks several of many; a switch is one boolean')
})

test('the DNS instructions are a definition list with an announced copy control', () => {
  const dns = read('../src/components/features/settings/AutomaticMembershipDnsPanel.tsx')
  assert.match(dns, /<dl/)
  assert.match(dns, /<dt/)
  assert.match(dns, /<dd/)
  assert.match(dns, /role="status"|Copied/)
})
