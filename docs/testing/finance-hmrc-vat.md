# UK VAT returns in the HMRC sandbox

The developer runner exercises the VAT submission flow with a test organisation and synthetic figures.
It cannot contact production, read a team's books, mark a compliance deadline as filed or pay VAT.
It has no REST or agent entry point. Finance tracks manually recorded events independently.

## Try the flow offline

From the repository root with the locked dependencies installed, run

```sh
pnpm --filter @nessie/api exec node --import tsx test/finance-hmrc-sandbox.ts --demo repayment
```

Choose period 1. Verify £240.10 of output VAT and £320.15 reclaimed. Box 5 should show
£80.05 **to reclaim**. Enter `SUBMIT TEST` to see a simulated receipt. Run again with
`payment` for £160.05 to pay or `nil` for all zeros. Press Enter at either prompt to cancel.
Demo mode uses no network or device data and ignores all sandbox credentials.

The GB calculator processes domestic sales and purchases for a fixed sample quarter in 2026.
HMRC's canned obligations can have historical dates. The runner sends only the nine example
figures and the key from the chosen obligation, with the declaration flag set after confirmation.
It accepts no imported working papers. The [working paper](../standards/finance-docs.md#uk-vat-working-papers) has separate tests for Northern Ireland goods. A simulated receipt cannot validate a business’s tax treatment.

## Before anyone connects

Keep connected runs on hold until the test owner records the following decisions privately.

- Identify the controller, purpose, legal basis, contact for rights requests, recipients, locations, transfers, retention and disposal in a notice for each operator. Review UK and EU data protection, PECR device access, representative and DPIA requirements with the privacy lead. A prompt records an operator’s choice to proceed. It cannot establish the lawful basis. See [ICO privacy information](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/the-right-to-be-informed/).
- Use a dedicated, encrypted test desktop, local terminal and browser. Limit access to the tester and designated evidence owner. Exclude the test directory and terminal output from sync, shared backups, recordings and support logs. Only use an organisation created by HMRC for this run. Verify the VRN from its creation record. A nine-digit format check cannot verify provenance.
- Document HMRC’s instructions for the missing application MFA and licence headers. Keep the date, applicable desktop specification version and decision. Any unexpected validator error or warning blocks sign-in. Agree any exception with HMRC before changing the gate.
- Device identifiers and the OS login (including a Windows domain when present) distinguish the installation and user. Network addresses, their timestamp and timezone describe the connection. Display size, terminal dimensions, device model, OS and Git revision describe the client. HMRC receives this data for fraud checks **before sign-in**. Check the actual screens, OS and clean Git revision first. No SSH or automated sign-in.
- Plan a disposal date before collection. Keep the same installation UUID throughout testing. At decommissioning, resolve outstanding attempts, preserve required evidence under the agreed schedule, remove test secrets, local UUID, browser profile and attempt records, check backups and record disposal. Stop and escalate unexpected collection to the privacy lead.

## Test with HMRC

1. Register a [Developer Hub sandbox application](https://developer.service.hmrc.gov.uk/api-documentation/docs/using-the-hub).
   Subscribe to VAT (MTD) 1.0, Test Fraud Prevention Headers and Create Test User.
   Register `http://localhost:5467/hmrc/callback` as the exact OAuth redirect URI.
   Create an organisation with the `mtd-vat` service using the
   [Create Test User API](https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/api-platform-test-user/1.0).
   Use its nine-digit test VAT registration number (VRN). Keep test credentials private.
2. Build the workspace dependencies of `@nessie/runtime` and the package itself with the normal
   development build. The network path uses its IP-pinned transport.
3. Supply `HMRC_SANDBOX_CLIENT_ID`, `HMRC_SANDBOX_CLIENT_SECRET` and `HMRC_SANDBOX_VRN` in the
   local process environment. Never pass secret values in arguments, CI jobs or transcripts.
4. Set `HMRC_SANDBOX_DEVICE` to a JSON object describing the workstation and terminal in pixels.
   Supply actual values for `manufacturer`, `model`, an array `screens` with one object per
   display (`width`, `height`, `scale`, `depth` in bits), and `window` (`width`, `height`).
   The runner also sends local IP and MAC addresses, OS account, OS version, timezone and a
   UUID stored in `~/.nessie/hmrc-sandbox/device-id`. Use it on the originating desktop only.
   This runner has no licence key or application MFA. Discuss these omissions with HMRC under
   [missing header data](https://developer.service.hmrc.gov.uk/guides/fraud-prevention/getting-it-right/)
   before testing. Never substitute the Government Gateway second factor or invented values.
5. Start in an interactive terminal with the validator only. Declining either prompt stops before UUID creation or network access.

```sh
pnpm --filter @nessie/api exec node --import tsx test/finance-hmrc-sandbox.ts --headers
```

After consent the runner validates the [desktop headers](https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/desktop-app-direct/)
using an application token. Any errors or advisories stop the run. Record only the codes and header names.
After a clean check replace `--headers` with `--sandbox payment`. The submission repeats the check.
Open the one-time local link
on the same machine. Sign in at HMRC with the test organisation account. The loopback listener
waits up to five minutes. The runner requests `read:vat` and `write:vat` with PKCE, keeps tokens
in memory and discards them on exit.

Choose an ended open period from HMRC. Verify the VRN, period dates, balance direction and all nine amounts. A canned period may differ from the synthetic January–March 2026 records. The declaration is for a test business acting on its own account. A changed or missing period stops submission. A documented no-data response means there is nothing to select.

### Reconciliation

The runner reserves the test VRN and period on disk before the single POST. It prints a local attempt ID. Test on one installation only. A second machine has no knowledge of this journal. Use a fresh test organisation for another scenario. Never remove a journal entry to retry.

- Files under `~/.nessie/hmrc-sandbox/attempts` hold the period key, reviewed figures, example, revision, time and safe response metadata. A verified receipt includes the form bundle number and processing date. Save the receipt and correlation identifiers privately. HTTP 201 with incomplete evidence merits investigation even if the stored return matches.
- For a disconnect, missing result file, duplicate, throttle or ambiguous reply, use `--reconcile <attempt-id>` on the same desktop. It requests only read access. The runner also checks View VAT Return immediately after a receipt or ambiguous outcome. A match shows that HMRC has those nine figures. It cannot establish who filed or replace a lost receipt. If visibility is delayed, repeat the read later. Escalate a mismatch or unresolved case to the test owner. Never send another POST to resolve uncertainty.
- Run `--feedback` with the same test organisation. Check the timestamps and individual results for obligations, submission and view. Only retain redacted results. Missing, stale or incomplete endpoint evidence cannot pass acceptance. HMRC may still show open obligations after a submission.
- For negative testing set `HMRC_SANDBOX_SCENARIO` to `NOT_FOUND` for obligations or `DUPLICATE_SUBMISSION` or `TAX_PERIOD_NOT_ENDED` for submission. Clear it afterwards. No production endpoint, test data import, AI filing or payment path exists.

## Verification and production boundary

```sh
pnpm --filter @nessie/api exec node --import tsx --test test/finance-hmrc-vat.test.ts
```

The automated tests use a simulated transport. A passing demo or desktop header validation
does not verify a deployed web or mobile client. Those clients need their own
[connection methods](https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/),
team and business access checks, linked digital records, period reconciliation, durable
submission and receipt state and human review in Finance → Compliance. Complete the
[VAT approval steps](https://developer.service.hmrc.gov.uk/guides/vat-mtd-end-to-end-service-guide/)
for the actual product before enabling production. HMRC requests contact within two weeks
of completing the relevant API tests.

## Release decisions still required

Keep live filing disabled. Record the owner, date, revision, evidence and unresolved exceptions for each decision.

| Owner | Evidence needed before enabling a live service |
| --- | --- |
| Product and VAT practitioner | Define the supported schemes, adjustments and jurisdictions. Reconcile linked digital source records, tax points, FX, partial exemption, signed corrections and period locks to HMRC obligations and all nine figures. Preserve exports, evidence, change history and [digital links](https://www.gov.uk/government/publications/vat-notice-70022-making-tax-digital-for-vat/vat-notice-70022-making-tax-digital-for-vat). |
| UK and Czech counsel | Review actual software, support and AI activities, adviser registration, AML scope and territorial reach. Confirm customer terms, privacy notices, governing law, mandatory rights, limitation wording and any free pilot with a zero fee cap. Review the correct declaration and client authority separately before any accountant pathway. |
| Risk and insurance | Confirm cover and exclusions for tax software, professional errors, AI, outages, cyber and regulatory incidents. Distinguish underlying VAT from incremental penalties, interest and correction costs. Assign response owners and escalation channels. |
| Engineering | Require separate human filing authority bound to the selected team, business, VRN and reviewed revision. Check fresh access and declaration at submission. Demonstrate cross-team denial, revocation, changed figures, concurrent devices, durable receipt retrieval and crash recovery across replicas. No scheduled or agent filing. Test each delivered platform, accessibility and the matching fraud prevention method. |
| Operations | Before rollout assess exposure to old rolled dates and missed payments using authorised records. Check adjusted, previously reminded and closed rows with the account owner. Arrange timely customer communication, an alternative submission route, incident reporting and [error correction](https://www.gov.uk/vat-corrections). Verify balances separately from filing. |
| HMRC liaison | Verify Developer Hub terms and product-specific evidence, real sandbox calls and endpoint feedback. Complete the two questionnaires, production application and any separate recognition process. Ensure marketing matches the approval actually granted. |

See the [VAT service guide](https://developer.service.hmrc.gov.uk/guides/vat-mtd-end-to-end-service-guide/) and [Developer Hub terms](https://developer.service.hmrc.gov.uk/api-documentation/docs/terms-of-use). A desktop test cannot authorise a public service.
