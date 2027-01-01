# UK VAT returns in the HMRC sandbox

The developer runner exercises the VAT submission flow with a test organisation and synthetic figures.
It cannot contact production, read a team's books, mark a compliance deadline as filed or pay VAT.
It has no REST or agent entry point. The Finance apps remain unchanged.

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
It accepts no imported working papers. The GB calculator does not yet model Northern Ireland
acquisitions in boxes 2 and 9. Do not use these examples to validate a real business's tax treatment.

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
5. In an interactive terminal run

```sh
pnpm --filter @nessie/api exec node --import tsx test/finance-hmrc-sandbox.ts --sandbox payment
```

After consent the runner validates the [desktop headers](https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/desktop-app-direct/)
using an application token. Any errors or advisories stop the run. Open the one-time local link
on the same machine. Sign in at HMRC with the test organisation account. The loopback listener
waits up to five minutes. The runner requests `read:vat` and `write:vat` with PKCE, keeps tokens
in memory and discards them on exit.

Choose an open period that has ended. Check the VRN, dates, amounts and business declaration.
The runner rechecks the period after confirmation, then sends one return. Keep the sandbox
receipt's form bundle number, processing date and any returned receipt and correlation IDs
in private test evidence. On a duplicate or unknown outcome the runner calls View VAT Return
once and compares all nine figures. A match can be an earlier submission. No new receipt is
claimed. If it cannot verify the return, check with HMRC before trying again. The program
never retries a POST.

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
