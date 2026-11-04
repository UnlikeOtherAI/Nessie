# DeepCRM-only storage verification

DeepCRM is the sole CRM store. The selected team's stable UOA references link
it automatically; the first eligible owner/admin read prepares the standard
schema and agent tools under that person's own authority. Members never borrow
administrator access. Customer records remains the home for advanced field
mapping and connection repair, reached from Clients and DeepCRM's readiness
links. HubSpot uses the ordinary Apps connector mechanism for authorized agent use.

The change removes provider selection, the CRM step in Clients setup, the
dedicated HubSpot settings/sync routes, built-in HubSpot imports and direct
newsletter consent writes to HubSpot. Channel setup remains. Historical
credentials, record references and sync runs are preserved; no transfer or
data migration was performed.

## Focused checks

Portable checks ran on Windows Maxis in the task's isolated worktree. PostgreSQL
used a separate database and a data directory outside the checkout.

- Initial `pnpm exec turbo run test:crm-storage --concurrency=2 --continue`: 50 passed,
  none skipped (API 15, worker 7, admin 27, team-admin 1). The worker build
  completed through the same Turbo dependency graph.
- `pnpm lint:translations`: passed for en-GB, en-US, cs, de, es, fr and it.
- `pnpm lint:navigation-surfaces`: passed, including seven guard tests.
- Headless `admin/e2e/crm-storage/run.mjs`: 28 captures and assertions passed
  on each revision, using HTTP fixtures and no real customer mutations.

The final focused checks passed API 15, team-admin 1, admin 39 and worker 15
tests, with no skips. These include settings-menu tests and eight contact-form
job tests covering the same shared DeepCRM-only writer. A concurrent local run
hit five-second fixture-cleanup transaction limits on the busy Maxis disk;
the admin/worker rerun passed at concurrency 1 with unchanged assertions.
Legacy contact-form fixtures now assert preservation
and normal retry/block behavior without any credential read or HubSpot call.

One initial API fixture setup exceeded Prisma's default connection timeout.
The isolated database's disk checkpoints were slow; the complete rerun passed
with a 30-second connection timeout. No application retry or fixture assertion
was weakened. Private Deep.Agent dependency build outputs were reused only
after matching every source file and package manifest by SHA-256; provenance
and test logs remain under the task's external Maxis build-artifact directory.

## Rendered evidence

The [before inventory](assets/2026-11-04-crm-storage/before/coverage.json) records
base `e99a34463d1dbfe61ce520353c1087bebc1dd555`. The
[after inventory](assets/2026-11-04-crm-storage/after/coverage.json) records
`b45829ec4965c4f128a297379ac5709b55a21e72`. Later changes are evidence,
documentation and browser assertions, with no further rendered product change.
Both sets use the same light theme and 1280×1000 / 390×844 viewports.

The changed states are Customer records (collapsed, mapping expanded, member,
and UOA-unbound), Your settings navigation, Clients introduction, channel setup
and help, Add contacts import sources, DeepCRM app readiness for owner/member,
agent Access readiness for owner/member, and the retired HubSpot settings URL.
The PR embeds each matching pair. Unchanged Apps navigation is checked without
an extra screenshot row.

The first Opus review prompted corrected wording in all seven locales,
completed-loading and settled-animation captures, a ready CRM response fixture,
member/unbound coverage, and a mapping-error read path that permits correction.
The proposed manual “Link DeepCRM now” button was not added: the read already
performs that action automatically, with outage retry covered by the API tests.
Extra HubSpot onboarding notices and a dedicated transfer doorway were not
added because HubSpot now uses ordinary agent connectors. The generic app
connection badge and existing shared-shell layering were not redesigned.

The second Opus review read all 56 final images and confirmed the provider,
onboarding and import removals. Its remaining suggestions were assessed as
follows:

- A bound team without usable UOA identity cannot render the proposed silent
  missing-link state: `readRequestTeamName` and the roster assertion reject
  that read. The saved-mapping response does not bypass this check.
- Historical HubSpot authorities still need a reviewed migration. Production
  has no such authority; this change preserves their references and refuses
  active operations rather than inventing a migration screen.
- The unbound-team field-edit guard predates the storage simplification and
  remains separate recovery work. Automatic linking still requires a valid
  UOA team; its status message describes that prerequisite. A preparation
  mapping error now leaves the saved mapping readable, with the existing
  tool-refresh action available to surface the refusal. Additional inline
  field markers for that automatic-read error were not added.
- “These field names”, “not on” and the service-level connection badge were
  retained. The first points to the adjacent field-name fold, the second
  describes tool availability, and the badge describes the app connection,
  separately from the selected team's CRM readiness.

## Limits

The automated checks do not establish real HubSpot authentication or data
transfer, production UI behavior, or a live DeepCRM/UOA round trip. Read-only
production inspection found three CRM authorities, all DeepCRM. Public catalogue
matches mentioning HubSpot include reference tools; they do not prove CRM sync
support. The official connector requirements are in [HubSpot](../hubspot-sync.md).

Manual baseline verification used production `25cde616a70c15c9e0289694e6ac00457b1d0dba`
through the installed Nessie shell: Clients → CRM settings still showed the old
storage choice; People → Add contacts opened the actual form. UOA then ended
the session, and normal sign-in restored access. Verification moved to the
internal browser at the user's request. Final deployed-revision actions and
outcomes are recorded in the PR. No customer records were changed during the
baseline checks.
The internal browser also reached the ordinary HubSpot connection review using
the official endpoint. It created a private catalogue entry only; the review
was cancelled before connection authorization. OAuth and transfer remain
unverified.
Native apps were unchanged and required no local build or installation.

Monica's source review and proposed follow-ups are in the
[analysis](2026-11-04-monica-crm-analysis.md); none of those optional product
features was implemented in this change.
