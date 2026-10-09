# KiloMayo CTO rollout fixes

Tracker: https://github.com/UnlikeOtherAI/Nessie/issues/1160

## Findings and scope

- The valid Linear key request returned HTTP 503 on its first attempt and succeeded on retry. The common error mapper previously reported the action fallback (“Could not use that key”) for that status, obscuring temporary authorization/provider failure. The exact production upstream cause remains unproven. Forms now localize temporary UOA authorization and upstream availability errors without rendering provider text.
- OrgPortal swallowed switch errors. Host-address lookup also collapsed errors into no-address. A portal reached after a failed one-team lookup redirected to the canonical origin even when the verified team address was the same host. Different origins keep separate stored bearers; success here does not prove which team the canonical origin restores. The portal now reloads the verified same-host address, reports switch/address failure, and stays when no team address can be verified. Retrying only the address does not rotate an already-switched session.
- “Check access” is a technical diagnostic. User explicitly restricted it to UOA platform superusers above organization owners/admins. Both account and agent entry points read live UOA capability; every diagnostic request checks again. Missing, malformed, revoked and unavailable authority fail closed. Normal tool, browser, computer, app and research controls remain in their established homes, with a link to connected accounts for missing sign-ins.

- Cold authenticated host resolution previously used local membership after an unavailable UOA directory read; public host resolution also swallowed roster unavailability into HTTP 200 `{kind:null}`. The client cached these successful answers indefinitely. Both unavailable paths now report retryable 503 without a local membership fallback. The client retries once and waits for authenticated `/auth/me` restoration before the private lookup. Public resolution failure cannot render the previous team shell; stalled host/session resolution shows localized loading and offers a reload after 30 seconds. Production logs showing 200 do not prove which upstream condition produced that old response. Same-host recovery preserves pathname, query and fragment after validating the team address.
- Ticket details used implicit `auto` tracks in three inner grids. Long content expanded those tracks over the metadata column despite the outer grid’s `minmax(0,…)` columns. Explicit inner `minmax(0,1fr)` tracks keep descriptions, documents, attachments and comments inside their column.
- The mirrored ticket assignment returned 409 after a successful fields PATCH. The exact live error code remains unobserved. The known ASSIGNEE_NOT_LINKED refusal is now localized and assignment-scoped; its copy does not claim rollback or comment failure. Mapping the CTO agent to the owner’s external identity would reproject every owner ticket/comment, so it is not a workaround. Product worker assignment requires a separate focused slice using existing AgentTicketWork and preserving source human identity. Failed edit drafts can also survive dialog reopening; that is not proof of a persisted assignment.

- The original provider issue now appears in Attachments with its canonical identifier and safe HTTP(S) Open link, alongside existing PR attachments. The redundant top linked-issue notice is removed. Read-only source ownership remains explicit as wrapping, localized text beneath the original issue row, as well as the existing status/comment context. This is a derived row, not a persisted duplicate attachment. Existing external attachment links use the same URL sanitizer.
- The agent documents tree waited on an intentionally disabled organization-root query. The private scope now builds its tree from the selected space’s already authorized pages, filtering out pages from other spaces and distinguishing loaded-empty, loading and retryable error states. Document titles formerly sized against the viewport, producing 64px titles inside a roughly 300px embedded reader; published readers and editors now size titles against their own containers.
- Production blank-screen reports had no console error, and logs do not establish an auth loop or response body. The gate’s undecided-state blank render was verified in source and is now bounded by the loading/retry flow above. This does not claim the exact live upstream cause is proven.

## Identity authority issue and migration boundary

Existing User.superAdmin is a durable local role; it is not UOA ADMIN-domain platform authority and must not grant this diagnostic. The new diagnostic uses the additive live /org/me system_admin verdict, resolved by UOA against current ADMIN-domain DomainRole SUPERUSER after existing subject, credential-version, lifecycle and membership checks. It persists no role/profile copy. Existing operational surfaces still depend on the local flag: a separately scoped migration should audit each entitlement, switch UOA sessions to live authority, and remove the duplicate flag only after deciding how independent non-UOA installs are administered. This change does not claim that broader migration is complete.

## Verification

Minis: 60 focused admin form/navigation/host/assignment-copy/documents tests and 38 API host-disclosure/diagnostic/UOA-capability tests passed. All seven translations passed lint. Isolated frozen-lock dependency install, Prisma generation and 37 prerequisite package builds passed. Admin and API lint/typechecks passed, including the CI line-length fixes. The final admin fixture build passed. Rendered suites passed: ticket geometry and safe original-issue/PR links at 1024×954, 390×954 and 1280×954 (DPR 2); private document reader/tree at 1220×954 and 390×954; member/organization-owner diagnostic absence and platform-superuser presence at 1280/390; 24 tenant entry/recovery cases, including stalled public resolution, resolver 503, cross-team restoration, unchanged deep links and switch/address retries. Synthetic before/after screenshots are kept in the local evaluation artifacts; no customer screenshots are committed. No build or test ran on the Mac. Production acceptance requires both the UOA contract and Nessie changes to be deployed, then live retry/navigation and ordinary-user diagnostic absence checks.

Focused Minis commands (from the isolated checkout):

```powershell
node --test --import tsx admin/test/form-errors.test.ts admin/test/tenant-navigation.test.ts admin/test/tenant-host-render.test.ts admin/test/task-assignment-errors.test.ts admin/test/documents-tree-model.test.ts
node --test --import tsx api/test/access-check-authorization.test.ts api/test/tenant-host-sole-team.test.ts api/test/tenant-host-team-membership.test.ts api/test/tenant-host-team-path.test.ts packages/team-admin/test/uoa-role-capabilities.test.ts
pnpm --filter @nessie/admin lint
pnpm --filter @nessie/admin typecheck
pnpm --filter @nessie/api lint
pnpm --filter @nessie/api typecheck
```

The built fixture evaluations use `NESSIE_TASK_DIALOG_E2E_FIXTURE=1`, `NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE=1`, `NAV_E2E_ADMIN_MODE=preview`, isolated admin/API ports 6455/6454 and the installed Windows Chrome executable:

```powershell
pnpm --filter @nessie/admin build
node admin/e2e/task-dialog/overflow-run.mjs
node admin/e2e/cto-access/run.mjs
node admin/e2e/tenant-org-address/run.mjs
```
