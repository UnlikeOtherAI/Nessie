# Live expense receipts

Open **Finance → Receipts** for the selected team. **Add receipt** accepts XML, PDF,
JPEG or PNG up to 10 MiB and requires the amount shown on the receipt. On a
touch device, **Take a receipt photo** requests the rear camera through the
system file picker. Camera availability depends on the device and browser.
Selecting a file or taking a photo counts as an unsaved change before any
typing. In the web editor, press **Cancel** and **Stay** to check the preview
is still there. **Discard changes** returns to the receipt list without saving.
Check the photo preview or choose another original before submitting. Enter the facts and choose a category manually for XML invoices. Nessie retains the original XML bytes for the monthly accountant package.

**Read receipt details** sends the source to the team's configured reader only
when requested. The form fills the printed merchant, date, currency, total and
VAT when legible. The merchant also supplies an editable description. People
review the fields and press **Add receipt** to save. On both the cash book
and employee forms, select GBP and return a simulated EUR scan. The merchant
and date can fill in, but the currency stays GBP and neither total nor VAT
comes from the EUR scan. With EUR selected, unedited amounts can fill in.
An unreadable original, a missing model or a declined OCR charge leaves
manual entry available. Switching
originals discards suggested values and keeps fields the person edited. The
read endpoint stores no receipt. The saved original still uses FileService's
image metadata policy. A source larger than 10 MiB must be retaken at lower
resolution or supplied as a smaller file. Open the saved row and
select the original to preview or download it. **Record expense** uses the saved
amount and currency, and asks for the account and date the payment occurred.
Open the expense in Transactions from the receipt, or open the receipt from its
transaction.

For itemised evidence, open **Line items** and choose **Add receipt line**.
Enter the description, quantity, unit price and tax treatment shown on the
original. For **Standard VAT**, include the rate. If the printed unit price
includes VAT, choose **Including VAT** and enter that price. Save or discard
changes to the lines before recording or linking the expense. A mismatch
prevents recording or linking an expense until you correct the lines or
receipt amount. Earlier
line revisions and the uploaded original remain available.

If you already uploaded a file with different details, choose **Open kept receipt**
to inspect its original and edit its details if it is still unposted. A file
saved by someone else, or without a recorded uploader, returns a duplicate
notice without a receipt link.

## Receipt access and history

An administrator with access to **Access rules** selects the team and opens
**Admin → Advanced → Access rules**. Under **Team cash book**,
grant **View** to everyone who needs the receipt workflow. Add **Edit** for
uploading receipts and editing their details or lines. Add **Create** for recording
an expense, **Link** for matching or unmatching a receipt against an existing expense,
and **Revoke** for voiding a receipt. A team can grant Edit to a person who captures
receipts and Create to someone who reviews and posts them. Review existing Create grants
and add Edit or Revoke explicitly where those people still need the corresponding actions.

New receipt history events identify the person who acted. Display names are resolved
from the selected team's current directory. The event keeps the person's stable reference.
Earlier events may have no recorded actor.

If the payment is already in **Transactions**, open the receipt and select
**Find an existing expense**, or open the transaction and select **Find a
receipt**. Choose a candidate and confirm **Link receipt**. Candidates have the
same amount and currency, belong to the selected team, and come from an open
cash period. They must be ordinary outgoing entries and cannot already have a
receipt. If both records have a supplier, they must name the same one.

To correct that link, open the receipt, select **Unlink receipt**, and enter a
reason. You can then link a different payment. The history records both links
and the unlink reason. The payment, bank match and original receipt stay
available. Reopen a closed bank period before correcting a link in that period.

To correct an expense recorded from a receipt, remove its match in **Bank reconciliation**, if one
exists. **Void receipt** records a reason and adds an opposite entry on the
chosen correction date. Use a date after the last closed statement. The
original, prior details and both entries remain available. A voided original
can be uploaded again with corrected details. Voiding an unposted receipt
changes its status without creating a ledger entry.

## Originals and storage

`FileService` charges each saved original to the team's storage quota. The file,
receipt, history and retry key commit together. When the quota is full, the
upload route returns HTTP 507 with `STORAGE_QUOTA_EXCEEDED` and the form explains
the refusal. Once space is available, the same key can complete the upload.
Duplicate detection compares uploaded file hashes. The receipt's Finance route
serves its private original to an authorized reader.

As for every upload, an organisation that strips image metadata (the default)
stores a photo without its EXIF and location data. The download is that stored
copy, checked against its own digest. Earlier receipts keep their existing
original. Downloads use the retained attachment for files already in FileService.
Receipts stored inline are read directly from the cash book and incur no
additional storage charge.

## Expense category

The receipt's **Expense category** section proposes one of the team's active
expense categories. A person accepts it, chooses another or removes it. Before
an expense exists the choice is kept on the receipt and is carried to the
expense when it is recorded or linked. A category the expense already has is
never replaced, and one archived since it was chosen is not carried. Once there
is an expense, the section reads and writes that transaction's classification
and keeps its tags; a split across categories is edited on the transaction.
Every decision joins **Receipt history** with whether it was the suggested one.

People who can change the cash book choose **Suggest category** on **Add receipt**
or on the saved receipt. The upload keeps the receipt first and requests a
reading for that original under the selected team's grant. A refused duplicate
opens the kept receipt only at the person's request. Opening a receipt reads its saved suggestion and available
model input types. `POST …/category-suggestion` requests a reading through `resolveOrganisationModel`
(the `medium` level under the team's residency) and the organisation-paid
`organisationChatJson` call, so usage joins the token ledger as
`finance-receipt-category` and a Ledger route admits funding before dispatch.
One answer is kept per input: the original's hash, the description, the
supplier, the active categories and the model. Reopening shows the saved answer
without another call. A failed call is asked again only by **Suggest again**,
and a request abandoned for three minutes is taken over by the next one.

The model receives the description, supplier, category names and either a
supported picture or up to five pages of PDF text. The original is sent to a
vision model or the approved document OCR service only on an explicit request.
For a text-only model, OCR wraps a JPEG or PNG in a private one-page PDF and
sends only the extracted text to classification. OCR requires the signed user
and team, configured Ledger service and an eligible team residency. Without
that path, people can still choose the category manually. Paired MCP can ask
for classification from an existing PDF text layer. Original image processing
requires the person's explicit receipt request. The classifier
receives no record ids, entered date or entered amount. The
answer stays on the receipt for people with `finance_cash` view; no agent read
of cash records is enabled by this.

| State | What the person sees |
| --- | --- |
| No expense category | Add one, with a doorway to Preferences |
| No model credential or no model for the team's place | Choose manually |
| A picture and a model whose connector takes no images | Choose manually |
| Scanned, encrypted or damaged file with no readable text | Choose manually |
| The model matches none of the categories | Choose manually |
| The call fails or answers in the wrong shape | Choose manually or ask again |
| No credits left | Nothing is saved; choose manually |
| Contents that are not the claimed file type | The upload names the file |

A connector that accepts images does not prove the model behind it reads them.
An OpenAI-compatible text-only model answers with an error or an unreadable
receipt, which the person sees as one of the states above.

## Focused checks

Version 3 of the receipt detail route adds printed merchant and VAT to the receipt and its edit history. Version 2 omits those fields. The route accepts `X-Nessie-Finance-Receipt-Detail: 2` for the
original's media type, tax-inclusive lines and their history. Without the header,
the response uses the original strict contract. If the current lines or
requested history include a tax-inclusive price, the original contract returns
`FINANCE_CASH_RECEIPT_UPGRADE_REQUIRED` with HTTP 426.

Set `DATABASE_URL` to a disposable migrated database with `clients_finance` in
its name and export `TZ=UTC`. Run the focused suite.

```sh
pnpm exec turbo run test:finance-cash --filter=@nessie/api --concurrency=2
```

The receipt route case covers the actual download response bytes, selected-team
isolation, view-only policy, separate capture and posting grants, actor history,
currency precision, command replay, private duplicate references, stale edits,
bank match refusal, and compensating entries. Link and
unlink assertions cover both candidate directions, link replay, stale revisions,
competing receipts, supplier and currency conflicts, transfer and reversal
exclusion, closed bank periods, and retained bank matches and original bytes.

The category cases use a local stand-in for the provider's chat endpoint. They
cover what is sent, one call per input, accept, correct, carry, roles and each
state above. They show nothing about what a real model reads. For that, run the
[Finance journey](finance-postgres-journey.md) with `NESSIE_MODEL_PROVIDER`,
`NESSIE_MODEL_BASE_URL`, `NESSIE_MODEL_NAME` and `NESSIE_MODEL_API_KEY` naming
a real model, and upload a text PDF and a receipt photo.
`pnpm exec turbo run test:finance-cash --filter=@nessie/admin` covers the shared
presentation model.

In a desktop and phone browser, select a team with cash-book write access.
Upload a sample file, edit its reference, download the original, then record the
expense to an account of the same currency. Reload and inspect the receipt,
transaction and account balance. Void it and inspect both entries and the
history. For an expense already recorded, link the receipt from Transactions,
open it from the transaction, unlink it with a reason, and select a different
expense from the receipt. Check the account balance and bank match. Switch teams and verify the saved receipt URL and original are
unavailable in the second team. Keep evidence outside Git.

### Receipt model on Maxis

The real Fastify routes ran with a migrated PostgreSQL database, a synthetic
local team, and Strata's `inkling-2-mini-sq-10` model. The text PDF read Harbor
City Cabs, 26 November 2026 and £12.50. It suggested Travel. The owner confirmed
the category separately, and receipt history stored that person's actor ID.
The scanned JPEG PDF returned `unreadable`, and the API stayed healthy. The
PNG returned `model_cannot_read_images` and had no suggestion. The local team
had no signed Ledger OCR grant. A separate protocol test used a synthetic
signer to check private OCR input, text-only classification and HTTP 402
credit refusal. It exercised the transport contract with a stub response.
Dictator's browser was unavailable for this walkthrough.

### Receipts handed in by employees

A member opens Finance → My pay and expenses → Add receipt. The signed UOA subject and selected
team own the submission. A bookkeeper opens Finance → Receipts → Receipts to check. Returning a
receipt requires a reason. The employee can amend and resend a returned receipt with its original.
Corrections survive a focus check or page reload within the same sign-in. A newer returned revision starts
from its saved facts. Sending reads the form fields as displayed and clears the local draft on success.
After a resend, **Previous submissions** on the employee and bookkeeper detail pages shows the earlier
fields, submission time and return reason. Each resend archives the stored return in the same transaction.
A receipt already awaiting correction at upgrade is archived on its next resend. Values overwritten
before upgrade cannot be recovered from the original upload's request hash. History is included only
on a scoped detail request carrying `X-Nessie-Employee-Receipt-History: 1`.
Accepting creates one unposted cash receipt and its recovery record under the cash book lock. It
references the same FileService attachment and stored digest. Posting or reimbursing an expense is a
separate decision. Employee endpoints accept neither a subject nor a team selector.

Issued payslips appear on the same page when the payroll service finds a finalized entry linked
to the signed subject. Only availability is returned before confirmation. The UOA action digest
binds the payslip purpose, session, person, organization, team and identity generation. The API
checks the five-minute confirmation and current membership before sending a payslip, and records
the download in the audit log. Names, pay numbers and document addresses confer no authority.
