# Authenticated product visitors

A registered site can authenticate its own visitors while the installation’s agent acts under an administrator’s explicit sponsorship. Visitors receive no Nessie user, login, refresh token, team membership, ordinary API access or procedure publication permission. The sponsor’s UOA identity is used only for authorization and billing.

## Operator setup

1. Create a site agent in the owning organization and team with the exact HTTPS frontend origin and product name.
2. In **Authenticated product visitors**, enter a namespaced opaque product tenant reference and the product backend’s public RSA signing JWK. Never paste a private key.
3. Authorize usage with the current administrator’s exact UOA assurance. Reauthorizing, changing keys or disabling increments the authorization revision and invalidates outstanding visitor work.
4. Load the official script only inside the product’s authenticated shell, with `data-assistant-name`, `data-installation` and `data-session-endpoint` attributes. Dispose it on logout or identity changes.

The authorization retains the original assurance reference, including its expiry and revocation boundary. A newer sponsor login is never silently substituted. An operator renews expired authorization here; product visitors never see a provider login.

## Backend contract

The same-origin session endpoint must authenticate the current product person, tenant, session and current permissions. It signs a fresh RS256 JWT with `typ: site-agent-host+jwt` and the registered JWK’s `kid`. Claims are exactly `iss`, `aud`, `sub`, `sid`, `tenant`, `installationId`, `hostOrigin`, `jti`, `iat` and `exp`.

- `iss` and `hostOrigin`: registered frontend origin.
- `aud`: `nessie:site-agent:<installation-public-id>`.
- `installationId`: installation public UUID.
- `sub`, `sid`, `tenant`: opaque, namespaced references of 16–128 URL-safe characters. They are product references, never UOA identities or profile data.
- `jti`: fresh UUID; `exp` at most 30 seconds after `iat`.

POST `{ assertion }` server-to-server to `/api/site-agent/host/:publicId/handoff`. Return its token plus an opaque `contextRef` binding this exact product tenant, person, installation and browser session to the official SDK. Keep that reference stable within the session; change it when any of those boundaries changes. The SDK retires the old instance before using a different context. The random token expires within 15 seconds and can authorize exactly one protected-frame request. Do not log, persist or put tokens in URLs. The frame requests a fresh handoff for config, page admission and every inference round; host cookies and credentials never reach Nessie.

The installation’s agent is the acting identity, with no effective human. Billing retains the separately captured sponsor proof. Visitors have isolated page observations and shared-per-session round quotas. Sponsor access, installation state and grant revision are rechecked before inference and before returning actions. The SDK rechecks the host session before page inspection and action dispatch, including direct native WebMCP calls. Removing its owning script disposes its frame and tools, including a script response that arrives after logout. Business tools must still enforce the product person’s current permissions at execution time.

## Verification

Run the browser SDK tests, sponsored handoff database tests, existing site-agent admission/publication tests and admin typecheck. Exercise the deployed authenticated product without relying on a Nessie login: page inspection, navigation, a permitted action, denied roles, two-person isolation, logout, expired/replayed handoff and sponsor revocation. Preserve screenshots of the actual product and the exact deployed revisions.


## Product-owned dock and durable chat

The official script accepts `data-mount="<element-id>"`, `data-launcher="false"`,
`data-open="false"` and `data-presentation="product"`. The product owns its sidebar,
dock, fullscreen layout and business activity. One mounted iframe owns the shared
Nessie composer, transcript and page-action loop. Keep its mount in the same DOM
position across layout and history changes.

The returned handle exposes `chat`, `subscribe`, `setPagePresentation` and
`setResourcePresenter`. Chat commands are bounded list/open/new/read/stop operations.
A product presentation adapter reveals its current business page, commits layout
and returns a restore callback. A mounted product turn cannot inspect or act
without that presentation. Keep one presentation across the entire turn;
replacement, suspension or disposal revokes it and aborts outstanding page work.

Frames using `sdk=chat-v1` opt into protected host history. Earlier frame clients
retain their existing stateless protocol. Host conversations are scoped to
installation and the stable opaque product person reference. Every operation
redeems a fresh product admission and rechecks the sponsor. No product person,
profile or membership is copied into Nessie's human identity tables. Keep product
person/tenant references independent of signing-key rotation.

History retains accepted user text, bounded generated replies, opaque resource
references and round/action digests. DOM snapshots, executable action arguments,
credentials and screenshots are not retained. An accepted submission ID reconciles
a lost response; it never replays an issued action. A second tab can read a running
conversation but cannot take over a live execution owner. Expired owners become
interrupted, preserving their history. A subsequent request must inspect the
product before repeating an uncertain write. History pages and model-context
limits are independent. A read receipt acknowledges the version actually displayed
at the visible transcript's end; hover and hidden views remain observational.

## Host-resource cards

A successful product tool can return `hostResourceCards`, containing at most four
`{type:"host_resource",schemaVersion:1,resource:{type,id}}` references. Only explicit
tool metadata becomes a card; model prose is not interpreted as card authority.
Nessie stores references and renders its shared read-only blocks. The host resolves
current facts and permission through `setResourcePresenter`; no business state is
copied into Nessie. Supported blocks are text, fields and chips, with one optional
`open_resource` action. Product text renders literally, without Nessie attachment
or ordinary account APIs.

Resolving and opening each card checks current host admission. Open resolves the
presenter again and navigates only through the host callback. This protocol has no
URL, arbitrary method, approval or mutation command. Resource cancellation reaches
the host, including conversation changes and frame disposal. Read-only resolutions
queue behind four active requests; an explicit open takes the next free slot.
The product continues owning proposals, approval decisions, permissions and their
notification/read state.

## Mounted integration verification

`admin/e2e/site-agent-mounted-chat/server.mjs` supplies the real protected frame,
shared chat controller and built official SDK with synthetic admission/inference.
KiloMayo's `organization/web/team/e2e/your-guy/mounted/run.mjs` exercises that frame
inside the actual product shell. Set `YOUR_GUY_NESSIE_WORKTREE`,
`YOUR_GUY_MOUNTED_EVIDENCE_DIR` outside either worktree, and `CHROMIUM_PATH`.
Run the SDK build first. This fixture complements real database isolation and
action-claim tests; it does not establish production inference or SSO availability.
The final product acceptance must still run against the deployed authenticated site.

## Interactive decision rounds

Each independent turn admits a Trigger delivery before reading published procedures or dispatching a decision. A host turn records the verified installation sponsor and executes under the host agent's existing scope. A member turn records the signed-in person. The binding covers the selected tenant, installation, current session, page instance and goal. Durable rounds use the host turn ID. The stateless chat response returns a single-use continuation for the next action round. Page observation, dictation and transcript recording do not themselves start agents.
