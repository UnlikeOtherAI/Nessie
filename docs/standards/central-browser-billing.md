# Central cloud browsers and customer billing

The provider account belongs to the whole Nessie instance. Its home is
**Super users → Cloud browsers**. Only a human instance superuser may read
operational connection details, verify a project, rotate the key or disconnect.
Organisation and team administrator roles grant none of these rights. Personal
and company connection screens show availability, price and browser preferences;
they do not collect keys. Legacy chat setup cards refuse submission.

The superuser form marks each missing field on submit. Whitespace alone is
empty. The web form focuses the first missing field and keeps the other
field's error in place until it is edited. Incomplete submissions never
contact the provider.

## Price and payer

Nessie charges the verified Browserbase minute rate plus 10%. Browserbase bills
started minutes with a one-minute minimum. Nessie absorbs the fixed monthly
subscription; minutes included in that subscription have the same customer
rate. The fixed fee is never allocated across customers. On the Developer
account inspected on 15 November 2026, the variable rate is $0.12/hour, so the
customer price is $0.0022 per started minute. A 60-second session costs $0.0022;
a 60.001-second session costs $0.0044. These examples are not runtime defaults.
The accepted, dated UOA tariff is the authority. Provider source:
[Plans and pricing](https://docs.browserbase.com/account/billing/plans),
“About billing minimums”; the logged-in account was checked through Kelpie.

Customer screens, release notes and website instructions show the final minute
price and started-minute rounding. Provider rates and markup belong only in
operator configuration and engineering documentation, following the customer billing standard.

UOA owns the live prepaid wallet, shared spending holds, run budgets, immutable
tariff and customer debit. Nessie stores only delivery state and stable identity
references. A physical browser reserves its bounded maximum before creation.
The original payer and first run remain accountable for that browser. Another
owner may join only within the same team and payer; joining cannot extend the
provider deadline or hold. This allocates one physical cost to the opening run,
without charging twice for overlapping tabs. A different payer must wait for
the shared context to close or use a separate context.

The customer's doorway is **Billing** from the funding refusal. Usage appears
in the existing Credits history with billed minutes and the original person.
Sandbox credits cannot fund real browsers. Missing billing configuration,
insufficient prepaid funds or an expired tariff refuse provider creation.

## Provider custody and recovery

One platform connection has no organisation, team or user owner. Saved contexts
retain their own organisation, team and personal-principal boundaries. A database
trigger allows that shared provider parent while refusing another organisation's
legacy parent. Connection custody cannot be transferred. Retained old keys are
for stopping existing sessions and retiring contexts, never new admissions.

The durable browser UUID is both the UOA dispatch ID and Browserbase metadata.
One UOA claim and one persisted create marker permit one provider call. A lost
response triggers lookup of the original session, never a second create. Only
durable no-dispatch evidence or a definite HTTP rejection can release an unused
hold. Empty lookups, timeouts and server errors preserve the obligation.

The reaper stops the original browser, fetches its terminal receipt and retries
settlement. Failed stops use a persisted due time with a 30-second to 15-minute
backoff, so broken older credentials cannot starve later browsers. The five-minute
stop lease is independent of billing delivery updates and recovers after a crash.
Every stop keeps its original claim generation, including workers delayed before
their first provider read. Saved-context deletion also yields failed attempts
to later work and excludes contexts that still have a live browser.
Failed stop responses still check the original provider session for terminal
confirmation; a failed response alone never marks a browser stopped.
An ownerless failed stop retries when due, without waiting for the original
maximum browser deadline.
UOA commits the liability and debit atomically and returns the same
result for repeat receipts. Revoking a human session blocks new dispatches but
does not prevent settlement of incurred costs. Unexpected proxy traffic or an
overlong provider session remains in reconciliation and blocks new admission
on that connection. UOA Billing → Usage exceptions lets a current platform
superuser review the immutable receipt, cap the debit at the original hold and
record any excess as a waiver. A retry then observes the settled decision;
reverify the connection after fixing the provider issue. Proxies, provider
recordings, logs and CAPTCHA solving are disabled in the paid create request.

Same-project key rotation can repair live or unsettled work. Changing projects
or disconnecting cannot strand sessions, unpaid receipts or saved contexts.
Reset the affected saved browsers and let provider cleanup finish first.

## Deployment and verification

Member availability distinguishes a missing provider connection, a connection
needing repair, unavailable tariff/runtime configuration, missing current team
access and a temporary billing outage. Only a confirmed insufficient-credit
refusal offers credit recovery. A spending-limit refusal points to budgets in
Billing; tariff/runtime faults ask the instance superuser to review UnlikeOtherAI
billing; temporary failures offer an explicit retry without automatically
repeating the original browser action.
Confirmed card/setup or seat-payment refusals from UOA open the existing Billing
surface with a neutral message to contact the organisation administrator. They
never suggest adding credits or retrying a temporary outage. Unproven payment-method
binding remains a generic temporary failure. UOA checks current card and seat
eligibility at reservation and first dispatch claim; receipt and release recovery
remain available for incurred usage.

Deploy UOA's browser protocol and migrations first. A UOA platform superuser
publishes the project tariff in **Billing → Nessie → Cloud browsers**, then
creates a separate **Browser runtime** app key using Nessie's existing actor
issuer and public key. Set repository secret `UOA_BROWSER_RUNTIME_APP_KEY_NESSIE`
before promoting Nessie. Deploy validates distinct lifecycle/browser keys and
installs them, with the actor key, through SSH stdin into the protected Compose
environment. API and worker use that environment. No Browserbase key goes into
Actions: the instance superuser saves it through Nessie's encrypted secret store.

Run `test:browser-billing` through Turbo with a dedicated migrated `DATABASE_URL`.
It covers provider receipt validation, cancellation proof, lost create/settlement
responses and cross-team context refusal. The full browser-cloud suite retains
tab/control/login tests with explicit synthetic funding. Financial tests use a
stateful synthetic provider and ledger. The separate
[`test:browser-contract` gate](../testing/focused-gates/central-browser-billing.md)
crosses the production Nessie adapter and actual UOA authenticated routes with
two isolated databases, including lost-response settlement and wallet concurrency.
Its provider, opening credit and Stripe account identity remain synthetic;
neither gate proves a live paid deployment.
Manual verification and screenshots must use Kelpie on the user's Mac.

Agent Designer, including its design form, never collects Browserbase keys in chat.
Clients services use the installation connection and direct provider setup or repair to
Admin → Super users → Cloud browsers. Retired tenant credentials do not appear in
company account lists or their attention counts.
