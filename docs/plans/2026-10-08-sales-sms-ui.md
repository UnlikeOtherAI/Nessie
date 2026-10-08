# SMS in Sales: reviewable UI proposal

Status: **design preview, awaiting product review**. No SMS integration, provider
account, real number, purchase, verification submission or outbound send is
implemented by this change. The user asked to begin with the UI so the workflow
can be reviewed before implementation.

## Product decisions

SMS belongs in the existing Sales communications surfaces (currently implemented
under `/comms`). A number is a team-owned `CommsEndpoint`, and messages use the
existing stream, conversation, response obligation, claim and send-fence model.
The home is **Sales → Channels**. Doorways are **Add SMS channel**, an SMS
conversation's **View SMS channel**, and **Agent → Communication channels**.
There is no separate SMS inbox, agent messaging database or local user account.

One UOA organisation can contain several **legal businesses**. UnlikeOtherAI
Ltd (UK) and UnlikeOtherAI s.r.o. (Czech Republic) appear together in the example.
These are business-registration settings, not new UOA organisations or teams,
and not customer CRM business records. Each number records its actual legal
business and selected team. Verification of one entity never verifies another.
The number country is a separate choice from the business's incorporation
country; eligibility remains a provider decision.

Organisation administrators manage legal business details; selected-team access
governs channels and messages. Another team's accounts, numbers, conversations
and documents must not become visible through a business selector. Product
registration details do not replace UOA's human identity or membership authority.
Compliance evidence is not available to agents.

“An agent has SMS” means an explicit permission and reply assignment on this
channel, with its legal sender shown. A person can take over a conversation,
which pauses its automatic replies until explicitly resumed. Switching off an
agent's replies differs from pausing all sending on the channel.

## Review walkthrough

The preview opens on two existing channels: active UK sales for the Ltd, and a
Czech setup awaiting provider review for the s.r.o. Use the separate **View**
selector at the top to inspect first-visit, pending and failure states.

1. **First visit** explains SMS and starts setup.
2. **Choose business** selects an existing legal entity or adds another in the
   browser-only demo. This does not create an organisation or a team.
3. **Choose number** separates country, a new number and an existing Twilio
   number. Inventory and rates are explicitly illustrative, not a reservation.
4. **Business verification** shows an example adaptive-form layout. The real
   requirements must come from Twilio. File selection does not upload bytes.
5. **Under review / Action needed** gives the current step and the next action.
   Provider approvals never happen merely because someone clicked Continue.
6. **Confirm number cost** gives an explicitly illustrative recurring rental
   and per-segment quote; consent is required even for the simulated purchase.
   **Messaging registration** then shows why acquisition is not activation.
   Only the separate design toolbar can simulate an external provider approval.
7. **Ready to activate** selects automatic replies, handover instructions,
   destinations and a message budget. Explicit confirmation enables activation.
8. **Active channel** shows business, team, replies, limits and pause/resume.
9. **Agent's channels** uses the same channel detail, without a second setup.
10. **Conversation** shows sender attribution, delivery state, takeover, separate
   SMS/internal-note drafts and simulated sending. Opt-out and uncertain
   delivery block sending even after takeover; internal notes remain available.

The future product must keep setup drafts and document references across Back
and re-entry; the prototype currently keeps business selection in the URL and
reply settings in browser memory, and resets the demonstration on refresh.
This preview establishes interaction and visual decisions, not persistence,
authorisation, consent enforcement, accurate pricing or provider delivery.

## Decisions for review

- Keep the legal-business picker in SMS setup; management of our own legal
  businesses should also be reachable from organisation settings, clearly
  distinct from the Sales customer-business directory.
- Default to people answering until an administrator deliberately enables an
  agent. The returning example demonstrates Scout already enabled.
- Show acquisition and usage charges before a real purchase. The current
  preview has an explicitly illustrative quote and simulated purchase only.
- Choose the first supported countries and who operates the parent Twilio
  account before implementing the live onboarding process. Country rules,
  subaccount boundaries, billing and live entitlement checks need their own
  implementation review; this preview does not silently settle them.

## Implementation constraints after UI review

Extend the existing provider vocabulary and the Meta/shared-mail transport seam.
Do not apply the personal OAuth `CommsEvent` connector as a second Sales store.
Keep actual provider credentials sealed and out of browser/API responses and
agent prompts. Verify inbound and delivery signatures before enqueueing,
deduplicate provider IDs, use durable jobs, and preserve the existing unknown
delivery fence rather than retrying an uncertain send or number purchase.

Activation must distinguish number capability, business/number regulation,
sender registration, destination permissions and operator authority. Pending,
rejected, provisional, expired and manual-action states are not “active”.
STOP/START signals supplied as provider structure can update suppression;
natural-language objections are model-judged under the existing intent standard.
The application must preserve consent evidence and recheck suppression at send.

Twilio primary references checked during design:

- [Subaccounts and Messaging Services](https://www.twilio.com/docs/messaging/onboarding/build-your-account)
- [Regulatory bundles and statuses](https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles)
- [Request signature validation](https://www.twilio.com/docs/usage/webhooks/webhooks-security)
- [Inbound messaging event and opt-out metadata](https://www.twilio.com/docs/events/event-types/messaging/inbound-message)

These inform the design only. No live provider credentials or customer data were used.

## Run the prototype

Source: `admin/e2e/sms/`. Uses the real ScreenHeader, SidebarMenu, DataTable,
Section, IdentityTile, Pill, Notice, TabBar, HelpRail and URL tab state.
It is a standalone development fixture, not a production route or build input.

From an installed workspace, set `NESSIE_SMS_E2E_FIXTURE=1` and
`NESSIE_ADMIN_PORT` to the worktree's free, fixed port; run:

```text
pnpm exec vite --config admin/e2e/sms/vite.config.ts
```

Open `http://localhost:<port>/e2e/sms/index.html`. Shared UI imports require a
secure browser context: a plain HTTP LAN IP fails at `crypto.randomUUID` before
React mounts. When the server runs on another development machine, forward its
fixed port with SSH and open localhost (for example,
`ssh -N -L 127.0.0.1:5495:127.0.0.1:5495 ondre@Minis.local`).
The localhost preview was also verified in the actual Codex browser after this
LAN-origin issue was found; no browser security setting was weakened.

With the same port exported, run the headless
walkthrough with `node admin/e2e/sms/run.mjs`; screenshots go to the fixture's
ignored `artifacts/` folder. No API or database is needed or contacted.
`node --max-old-space-size=5120 admin/e2e/sms/typecheck.mjs` checks the fixture
and its actual transitive source imports, using the same package source aliases
as its Vite configuration. Lint with `pnpm exec eslint admin/e2e/sms --max-warnings 0`.

The verification covers 17 states at 1280 and 390 pixels, horizontal overflow,
browser errors, legal-business selection, form gating, activation, pause/resume,
takeover, independent drafts and opt-out/uncertain-delivery send blocking.
Provider integration, live costs, actual jurisdiction requirements, native shell
gestures and translated product copy are outside this design preview.

## Review and verification record

The Windows Minis host ran the fixture lint, TypeScript check and headless
Playwright walkthrough. All passed at `d98b55b41`: 17 states at both widths,
plus setup/purchase/activation, team takeover, draft separation and send-block
interactions. Typechecking includes the imported shared components, not only
syntax transpilation. No Mac build, API test or database was required.

An independent Claude Opus review inspected all 32 original screenshots and
then all 47 revised screenshots (34 state views, two human-reply views, and
11 lower-scroll captures). The re-review found no blockers to presenting the
prototype. Review findings and decisions:

- Corrected business examples, conversation status after sending, the opted-out
  header, human identity during takeover, and the location of failure notices.
- Added acquisition cost confirmation and a separate messaging-registration
  wait; defaulted automatic replies off and made consent prominent.
- Simplified the mobile number table, fixed stretched pills, reduced repeated
  help, and corrected the agent breadcrumb and handover explanation.
- Included lower-scroll captures so controls below the phone viewport were
  actually reviewed. A final small CSS correction makes the context row opaque
  when that content scrolls under it; removed provider-console jargon and the
  unexplained Maya reference from the example transcript.
- Did not promise a review duration: no account/country evidence supports one.
  Did not promise uncertain delivery always resolves automatically. Did not
  treat an earlier enquiry as blanket consent to promotional messaging.
- Retained takeover during uncertain delivery: a person can own follow-up and
  internal notes while SMS stays blocked; the nearby text explains this.
- The View selector includes independent example moments, including a form
  before submission and that company's later pending/rejected states. It does
  not simulate a durable provider state machine or a real customer account.

Payer/account ownership, the initial country rollout, precise consent recovery
and uncertain-delivery escalation remain implementation/product decisions.
The current branch and preview are retained for the requested UI review.
