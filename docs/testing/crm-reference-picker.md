# Shared CRM reference picker

## Component contract

The native record selection body lives in
`admin/src/components/features/comms/crm-records/CrmRecordPicker.tsx`.
`CrmReferenceInput` uses it for reference fields, relationship selection and the
communications suggestion target dialog. Later hosts import the same component;
there is no second search, record form or name-based lookup.

`CrmRecordPicker` exports these props through `CrmRecordPickerProps`:

| Prop | Contract |
| --- | --- |
| `scope: CrmScope` | Provider and selected local team; an available authority ID/revision also fences local picker state. The component does not switch teams. |
| `targets: string[]` | Allowed native object IDs, intersected with the viewer's live catalog. One target selects the object type automatically; several require an explicit object choice. Records are never selected automatically. |
| `open: boolean` | Whether the selection body renders and may request records. Catalog discovery retains the existing behavior while closed. |
| `pickerId: string` | Stable host identity for the shared `reference_` cursor trail. |
| `disabled?: boolean` | Disables object/search controls and prevents selection callbacks. |
| `onSelect(selection: CrmRecordSelection): void` | Receives the exact catalog object, directory record and native record scope. The host owns the chosen value and closing its overlay. |

The exported `CrmRecordSelection` has three members:

- `object`: the chosen `CrmCatalog['objects'][number]`, including its native `id`, schema key, permitted label and name-field reference.
- `record`: the viewer-authorised `CrmRecord` directory row, including native `id`, permitted values, `redactedKeys`, record version, provider, team, object ID and observed authority ID/version.
- `scope`: `CrmScope` with `kind: 'objects'` and required `objectId`, `authorityId` and `authorityVersion`, taken from that record row. Provider/team also come from the row, after checking them against the requested scope.

Names are presentation only. Use the returned native IDs and
`crmRecordPath(selection.scope, selection.record.id)` for the canonical CRM
record. The catalog's object ID is retained; a role name such as business or
person never replaces it. No additional profile/detail read enriches a row or
fills a redacted field.

This callback is a viewer read, not a durable Finance reference or write
permission. A future Finance host must use its canonical resolver and immutable
binding contract before saving a reference or admitting an effect. The CRM
picker neither constructs that binding nor creates a customer.

## Existing host compatibility

`CrmReferenceInput` keeps every existing public prop:
`scope`, `targets`, `value`, `onChange`, `disabled`, `open`, `onOpen`,
`pickerId` and optional `toggle` (default `true`). Selecting a record still
calls `onChange({ objectId, recordId, displayName })`, then `onOpen(null)`.
Clear still calls `onChange(null)`. The selected-record link, translated labels
and open/close toggle retain their markup. With `toggle={false}`, the host's
overlay owns disclosure and no link, Clear button or toggle is drawn.

No caller changes are required in `CrmFieldControl`, `CrmRelatedRecords` or
`CommsCrmSuggestionTargetPicker`. Creation hosts and their callbacks are
unchanged.

## Query and authority boundaries

The component retains `useCrmCatalog`, `useCrmDirectory` and the common
`QueryState`, `Input`, `Select`, `RowList`, `Row` and
`PaginationFooter`. It adds no endpoint, route, grant, provider write or new
translation. Search remains server-side, bounded and paginated through the
existing directory. Its backend selected-team and viewer-redaction rules remain
authoritative.

Local object/search state resets when the principal, provider, team, requested
or catalog authority/revision, catalog schema, picker ID or target objects
change. The directory keeps its identity/team/object/search query keys; the
cursor scope also names provider, authority/revision and catalog schema. A
cursor from a previous search or authority is not reused. Principal IDs stay
out of that URL cursor scope.

Only rows matching the requested provider/team/chosen object and catalog
authority may render or reach the callback. A mismatched directory page exposes
neither its paging metadata nor its cursor. These checks do not substitute for
server authorisation, force a provider retry or claim that a cached response is
a fresh permission check. Errors and Retry still use the existing shared query
presentation. Unsupported/missing role explanations remain the owning host's
responsibility; this extraction does not claim all Finance availability states.

Normal authorised loading, empty, error and selection markup is unchanged. No
visual redesign or new rendered state is introduced. Stale rows from another
namespace are withheld. Matched before/after screenshots are not required for
this extraction; the existing CRM flow still needs headless integration
verification.

## Focused verification

The local-only `admin/test/crm-reference-picker.test.tsx` exercises actual
components and query facades with intercepted in-memory readers. It covers
explicit object choice, homonyms and exact callback identity, redacted values,
cursor paging and search reset, mismatched scope rows/metadata, disabled
selection, closed queries, error/Retry, authority replacement, late old-team
responses and the existing host payload/link/toggle contract. It is discovered
by the existing `test:ui` runner and must remain outside CI.

After dependencies are prepared in the coordinator's reserved verification
worktree, run from `admin/`:

`node scripts/run-tests.mjs ui test/crm-reference-picker.test.tsx`

Run the existing relevant headless user journeys through their real entry
points:

- `pnpm --filter @nessie/admin test:e2e:crm-records`
- `pnpm --filter @nessie/admin test:e2e:crm-profiles`
- `pnpm --filter @nessie/admin test:e2e:crm-suggestion-cards`

Use desktop and phone widths supported by each runner. Exercise a reference
field in creation/editing, the Relationships picker and Someone else in the
suggestion dialog. Check object choice, search, paging, keyboard selection,
clear/reopen, disabled selection and read failure/Retry. Record the host,
revision, fixture, actor, observed results and evidence. Keep screenshots and
durable data outside worktrees. The [existing focused CRM gates](focused-gates.md)
and [testing standard](../standards/testing.md) govern these runs; package unit
and database suites use Turbo with an exported `DATABASE_URL`.

## W03 worker evidence, 8 November 2026

Base: `802a91497cda6111eaefcaee78974f288d3742fe`; branch:
`t3/crm-reference-picker`. Implementation and this report stay in the assigned
`C:\Users\ondre\.t3\worktrees\Nessie\t3-126c7d2a` worktree.

Bounded static checks only were authorised for this worker on Windows Minis:

- Git whitespace checks passed.
- TypeScript syntax parsing passed for all three changed code files; each is below 500 lines.
- Repository ESLint rules reported zero errors and warnings for all three files. Installed tooling was read from the primary checkout without writing there.
- AST comparison confirmed the existing host parameter contract and presentation attributes are unchanged.
- All seven reused picker translation keys exist in all seven supported catalogs. This is a targeted catalog check, not a full translation-lint run.

Existing caller source and fixture scope shapes were reviewed. The pushed
revision is reported in the coordinator handoff. These results are not a
semantic typecheck or runtime test pass.

The worktree has no installed dependencies. Component tests, the existing CRM
browser journeys, seven-locale runtime checks and rendered-output verification
are unexecuted here and assigned to the coordinator's isolated Maxis
verification worktree. No heavy build, server, database suite, native app or
real-provider mutation ran. No central acceptance box or build-progress record
was changed; UI-003/006/010/013 remain unclaimed by this worker.

## Integration security refinements

The picker masks a primary-redacted record with its permitted native ID and strips explicitly redacted values from the selection callback. It admits rows only at the catalog authority revision and rejects an explicit scope at another revision. The directory cache key now includes its caller-supplied scope, so remounting at a new catalog/schema revision cannot reuse an earlier page. Added component cases cover masked DOM/callback data and a delayed same-authority revision read. These cases await Maxis execution.

At94ab21e1eb on Maxis, the local shared-picker gate executed9 cases with8 passes and no skips. The legacy-host case expected Clear, while the existing translated control says Clear selection; its exact button assertion now matches that unchanged catalog. No production label or host behavior was changed. A successful focused rerun is still required.
