# Navigation — how it is done

**Rule:** One navigation framework across `admin/`, `mobile/`, and `desktop/`. Person-requested transitions use `navigation/useOpenRoute` (consumer contract `PhoneNavigationContext`); automatic redirects use `useRedirect`. Never fork push, Back, overlay, or route-classification logic.
**Gates:** `pnpm lint:navigation-surfaces` (`scripts/lint-navigation-surfaces.mjs` owns explicit route modules `router.tsx`, `router-clients-routes.tsx`, `router-finance-routes.tsx`, `router-dev-routes.tsx`, `router-public-routes.tsx` — update it when splitting route families); browser journeys exit `0` pass, `1` fail, `2` blocked/empty.

## Table of Contents

Section numbers (`§1`–`§16`) are stable anchors for code comments and lints.

- [Mobile navigation review](mobile-navigation-review.md) — Ionic gesture-engine choice, alternatives, licensing, iOS/Android transitions.
- [Page types, containers and motion](page-types-and-motion.md) — §1 Page types, §2 Stack containers never scroll, §3 Motion.
- [Registry, Back, layout and nested stages](stacks-and-layout.md) — §4 Registry, controller & Back, §5 Layout, §6 Nested stages.
- [Overlays](overlays.md) — §7 Overlays.
- [Deep links, cold starts and screen headers](deep-links-and-headers.md) — §8 Deep links & cold starts, §9 Screen headers.
- [The native shell contract](native-shell.md) — §10 Native shell contract.
- [The native stack](native-stack.md) — iOS/iPadOS system navigation stack.
- [Verification, the settle, and interruption](verification-and-settle.md) — §11 Verification, §12 Focus/announcement/scroll, §13 Interruption & visibility.
- [Arriving with content, and drafts](content-and-drafts.md) — §14 Arriving with content, §15 Drafts.

## Shell invariants & §16 still planned

- **Empty-team recovery:** Uses tenant sign-in doorway `?intent=choose-team` ([team-hosts.md](../standards/team-hosts.md); grants no session/membership).
- **Billing reminder & hold:** Shell owns one reminder + dismissal (`ShellNoticeAnchor` under `ScreenHeader` when mobile web hides shell bar). While payment is held, shell renders hold page on every route except Credits & billing ([payment-admission.md](../standards/payment-admission.md)).
- **Search visibility:** Rail omits Search when web top bar or native tablet toolbar already exposes search directly (`/search` & phone nav remain available).
- **Modal-owned phone sheets:** Read enclosing overlay owner, keep sheet motion + focus trap + modal-owned menu layer/Back precedence.
- **§16 Still planned:** Centred Flow on `split` (§7); per-layer `useScrollMemory` on `split` + second-scroller lint (§11); draining remaining `NAVIGATION_KEYFRAME_ALLOWLIST` / `BESPOKE_DIALOG_ALLOWLIST` in `admin/test/navigation-gates.test.ts` (new entries refused).

## Admin & Clients homes

- **Flat direct homes (sidebar starts with Agents, landmark `Admin`):** Agents, Workflows (`/admin/automations?tab=workflows`, carries failed count), Computers (`/admin/personal/computers` activates shared home), Usage + Billing (`/admin/billing` manager-gated; ordinary members use nonfinancial Ask; [organisation-billing.md](../standards/organisation-billing.md)), Security, Apps and connections, Preferences, Appearance, People (supervised chats at `/admin/people/:userId/conversations?conversation=`), AI models (`/admin/models`, plus `?tab=audio` device dictation), Client tools, Phone numbers & Email addresses (owners/admins), Advanced, Super users.
- **Clients config belongs to Admin:** `/comms/accounts`, `/comms/saved-replies`, `/comms/crm-settings` sit under Admin's Client tools group (URLs unchanged, Back → Admin); Businesses/Locations/contact lists/merge suggestions stay in Clients. Retired HubSpot URLs redirect to Apps.
- **Agents & agent page:** Tabs `Agents | Site agents (owners/admins) | Agent Store` (tab switches replace entry; Back → Admin). Agent page strip: `About · Skills · To-dos · Sub-agents · Triggers · Advanced` (Advanced opens `?tab=documents|memories|access|activity`; Back returns to Advanced first). New agent replaces flow with conversation (failed open retries in flow).
- **Security (`/admin/security`):** Unified page for all: `Access keys | Nessie MCP | Sessions` (+ `SSO | Audit log` for org admins). Legacy `/admin/personal/security` redirects preserving filters.
- **Advanced vs Super users:** Advanced owns tool registry + red `Danger` tab (`/admin/advanced/tools?source=danger`, team/org admins only, makes no registry read). Super users (`/admin/advanced/super-users`, requires live app-wide super-user flag — never org owner/admin) owns `/admin/advanced/models`, `/admin/advanced/model-profiles`, `/admin/advanced/skills`, Agent Store review, Tool feedback, and Safeguarding (`/admin/advanced/safeguarding`, also needs safeguarding flag; [safeguarding-review.md](../standards/safeguarding-review.md#the-reviewers-page)).

## Computers (`/dev`) & monitoring

- Rail label **Computers** (root `/dev`). Collapsible shelves include `NEEDS YOU`, `TICKETS IN PROGRESS` and `T3 SESSIONS`. T3 starts folded on the web. On [iOS and Android](../standards/dev-section.md#in-the-phone-apps) it starts open when there are sessions.
- Peer split destinations (no page Back beside pinned menu; phone retains Back): `/dev`, `/dev/computers/:executorId`, `/dev/failing-ci` ([github-ci.md](../testing/github-ci.md)), `/dev/deeptest` (`/agreement`, `/example`; [deep-test-screens.md](../testing/deep-test-screens.md)). Security projects live in Projects (`/projects/security/:projectId`).
- Presence dot: green = online/draining, red = other; names/presence hydrate from team device cache ([content-and-drafts.md](content-and-drafts.md#saved-reads-and-freshness)). SysMon telemetry (CPU/GPU/mem/disk/uptime/top processes) uploads only while an entitled viewer actively views the computer (5s updates, 15s request expiry when hidden/covered; idle heartbeats omit readings).

<a id="superuser-section-rollout"></a>

## Work team section visibility & Channels Inbox

- **Section order & visibility:** Per-user order & project shortcuts in Appearance → Sections ([appearance-navigation.md](../testing/appearance-navigation.md)). Team admins configure defaults in Admin → People → Team section defaults (all 8 enabled; Channels & Docs always enabled; per-member `Team default | Allow | Deny`; admin with closed Admin can reach People via Appearance → Sections).
- **Channels › Inbox (`/channels/inbox`):** Depth-1 overview renders mailboxes + unread; depth-2 triage views: `/unread` (`?section=`, `?channelId=`), `/threads`, `/direct`, `/shared`, `/projects/:projectId`. Connected mail: `/all`, `/mail/:source/:accountId`, `/mail/:source/:accountId/threads/:threadId` (depth 3 `splitInline`), `/mail/compose` & `/mail/:source/:accountId/compose` (Flow). Legacy `/mail/...`, `/threads`, `/unread-messages` redirect here. `?agentCard=` or `/channels/inbox/unread?channelId=` fall back to web stack.

- **Unread previews:** On wide web layouts the selection stores only the channel ID. The preview and its destination come from the currently visible unread row. Filtering, a failed read or marking a section read must never leave a detached preview or a bulk read action for an empty section.

## Family shell

- Activated when `useTeamInterface() === 'family'` (`data-shell="family"`, `FamilyShellLayout`). Same framework, `PhoneNavigationViewport`, and `ScreenHeader` (no Help rail).
- **Sections (`admin/src/navigation/family-sections.json` & `.ts`):** Home (`/family`), Chat, Lists, Calendar, Notes, Helpers, Safe (admins), Parents (admins), Me (avatar), Setup. Each section lives in `admin/src/family/<section>/` (`routes.tsx`, `surfaces.ts`, pages), composed by `family/shell/routes.tsx` & `navigation/family-surfaces.ts`.
- **Gate & address mapping:** `SectionFeatureGate` maps work addresses via `familyAddressOf` (`navigation/family-addresses.ts`: `/channels/*` → Chat, `/admin/people/:id/conversations` → Parents, Settings → Me, boards/docs → Lists/Notes, agents → Helpers); disallowed/unmapped routes replace to `/family` (or `/channels` in work teams).
- **Native tabs:** Current apps build tabs from `family-sections.ts` (`mobile/src/core/navigation/family-tabs.ts`); legacy WebView shells consume `nessie:navigation-tabs`. Gate: `test:e2e:family-shell`, [focused-gates/family-shell.md](../testing/focused-gates/family-shell.md).
