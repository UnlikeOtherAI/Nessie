# Import clients from a spreadsheet

Open **Clients → Contacts → Import**, beside **Add client**. The same action
exists in **Customer records**. Import creates clients; it does not overwrite
existing records.

The Browser tools do not upload a local spreadsheet. Have the person use the
file picker for an upload, or choose an already accessible saved document.
Do not claim a file was uploaded without evidence from the dialog.

1. Confirm the destination team shown by the dialog. Choose it explicitly
   when several configured destinations are offered. Upload a file or select
   an accessible saved document version. For a native workbook, check the saved
   time: unsaved or newer edits are not included. Confirm that the source may
   be used in the named team's CRM. Private-conversation lineage cannot be
   widened by ticking this confirmation.
2. Choose the worksheet and its one-based header row. Inspect the literal
   sample, including blank or duplicate headings. Map each column to a live
   property, **Ignore**, or **New text property** with an explicit label.
   Check required properties. Treat AI suggestions as proposals to review;
   manual mapping and **Retry AI suggestions** remain available after a model
   failure.
3. Press **Review import**. Optionally use **Validate every row**, which creates
   neither properties nor clients. Review issues beyond the sample. Use
   **Correct mappings** for mapping errors; fix source-cell errors in the
   original file and start a new import from its corrected saved version.
4. Press **Import** once the create-only operation is authorised. New properties
   are prepared before client rows. If approval, information or permission is
   missing, resolve that named state in the CRM, then explicitly retry.
5. Read **Results**: imported, skipped, invalid, failed, uncertain and pending
   are different outcomes. Use the receipt pages and successful record links
   to check the result. **Download issues CSV** contains the row problems.

Uploads accept XLSX, XLS, XLSM, XLSB, ODS, CSV, TSV and TXT, up to 8 MiB,
20 worksheets, 10,000 rows and 100 columns. Formulas and macros are not run.
A formula column needs saved verifiable values; otherwise export plain values
or ignore it. CSV accepts comma or semicolon separators; TSV/TXT use tabs.

Closing or pausing stops later pages after the in-flight request. Reopen
Import or the Contacts URL with its `importId`; reading the draft offers
**Resume import** and does not resume writes. Staged sources expire after
24 hours. If a changed account or access clears the draft, use **New import**
rather than trying to recover private samples from another account.

An uncertain row may already exist. Check receipts and the CRM before any
retry. Eligible rows expose **Replay this row** explicitly; never replay the
whole source automatically. After a partially written import is blocked,
repair the cause and explicitly resume its remaining rows. Keep the receipt
links as the evidence for what actually happened.
