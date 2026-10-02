# UI consistency: navigation and forms

## Implemented surfaces

- Ordinary visible ScreenHeader Back uses the shared route resolver at every
  viewport. Explicit flow and panel owners preserve their local actions.
- Mail compose preserves chat/thread origins; cold links use the account
  fallback. Phone mail accounts display the message list, with reading on the
  thread route; split layouts retain the workspace reader.
- Access rules use a shared table with create Dialog and SettingsPanel footer.
- Operator News uses a shared table, create/edit Dialog and exact client paging
  over the complete authoritative catalogue. This small configuration index
  deliberately reads every article; operational histories remain server paged.
  Image staging, publication, deletion and error state remain in the editor.
- Backlog iteration creation uses the shared Dialog. Saved replies use the
  selected team's space, shared table and document editor doorway. Their search
  contract has a continuation cursor without totals or filtered page counts,
  so its bottom action honestly loads more documents.
- Organization headings and touched executor-session controls have all seven
  translations. Tool details use the available page width.

## Durable checks

`test:e2e:connected-mail` includes phone, tablet and desktop account Back and
Forward, filter/private-search retention, cold reply compose, and chat-origin
reply flows. It exercises the real shell with intercepted provider boundaries;
no real email is read or sent. Fixtures explicitly include the Clients menu's
counts and lifecycle APIs and fail on unhandled API requests.

`navigation-layout.test.ts` covers cold compose and nested Clients fallback
chains. `phone-navigation-stack.test.ts` covers same-depth thread/compose origin
retention and reverse transition payloads. The announcements database runner
uses the new Dialog entry points.

## Verification status

Admin TypeScript, touched-file ESLint and seven-locale translation lint pass.
Connected-mail screenshots cover phone/tablet/desktop real-shell journeys.
The separate form, Saved replies team-scope and executor-session rendered
checks remain pending integration; the announcements database runner has been
updated but has not been executed against a dedicated database in this tranche.
Native physical-device gestures and real provider writes are not claimed.
