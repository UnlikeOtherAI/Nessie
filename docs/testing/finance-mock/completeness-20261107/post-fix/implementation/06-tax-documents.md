# Reviewed tax-document evidence

Implementation is in progress. Invoice, receipt-line, supplier-default and review
default controls now share explicit 20%, 5%, 21% and 12% choices, zero rating,
exemption, outside-scope and reverse-charge treatment. Treatment values remain
distinct even when the supplier-charged tax is zero. No currency change chooses
a rate or jurisdiction. Existing numeric receipt percentages remain supported.

One decimal helper calculates tax from the once-rounded line net in minor
units. Invoice and receipt lines share that arithmetic. Invoice admission also
refuses unsafe aggregate totals. Seven-language option labels are provided.
The focused unit gate passes 367 cases with no failures/skips or database
coverage, including fractional pennies, all supported rates, preserved currency
decisions and aggregate overflow. Rendered acceptance is pending.

Document-regime context, retained financial party snapshots, separate supply/
tax/received dates and reviewed domestic-currency tax evidence remain open.
This rate-choice implementation does not establish VAT recoverability, compute
reverse-charge return entries, choose a tax scheme or approve statutory use.
Those choices belong in the existing document editors and readback, not a
second document dataset. Joined accountant export remains a dependent contract.
