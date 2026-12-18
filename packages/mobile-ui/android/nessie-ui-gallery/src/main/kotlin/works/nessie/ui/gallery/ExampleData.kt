package works.nessie.ui.gallery

import works.nessie.ui.NessieTone

internal data class ExampleTicket(
    val id: Int,
    val title: String,
    val owner: String,
    val time: String,
    val status: String,
    val tone: NessieTone,
    val unread: Boolean,
)

internal data class ExampleInvoice(
    val id: Int,
    val customer: String,
    val reference: String,
    val amount: String,
    val status: String,
    val tone: NessieTone,
)

internal val owners = listOf("Ana Novak", "Ben Okoro", "Chen Li", "Dana Petrova")

private val titles = listOf(
    "Split the Brightwater invoice",
    "Renewal reminder wording",
    "Onboard Northwind Trading",
    "Refund for order 7731",
    "Quarterly review deck",
    "Mailbox stopped syncing",
)

private val customers = listOf("Brightwater Ltd", "Northwind Trading", "Kestrel & Co")

private const val TICKETS_PER_PAGE = 10
private const val INVOICES_PER_PAGE = 8

/** Ten tickets a page, three pages in all. `page` starts at 0. */
internal fun tickets(page: Int): List<ExampleTicket> = List(TICKETS_PER_PAGE) { index ->
    val number = page * TICKETS_PER_PAGE + index
    val waiting = number % 4 == 0
    ExampleTicket(
        id = number,
        title = titles[number % titles.size],
        owner = owners[number % owners.size],
        time = if (number < 4) "09:${40 - number}" else "${number % 28 + 1} Dec",
        status = if (waiting) "Waiting" else "Open",
        tone = if (waiting) NessieTone.Warning else NessieTone.Info,
        unread = number < 3,
    )
}

/** Whole pounds with a comma between thousands, written the same on every device. */
private fun pounds(value: Int): String = value.toString().reversed().chunked(3).joinToString(",").reversed()

/** Eight invoices a page. `page` starts at 1. */
internal fun invoices(page: Int): List<ExampleInvoice> = List(INVOICES_PER_PAGE) { index ->
    val number = (page - 1) * INVOICES_PER_PAGE + index
    val paid = number % 3 == 1
    val overdue = number % 3 == 0
    ExampleInvoice(
        id = number,
        customer = customers[number % customers.size],
        reference = "INV-${20_400 + number}",
        amount = "£${pounds(980 + number * 37)}.00",
        status = if (paid) "Paid" else if (overdue) "Overdue" else "Sent",
        tone = if (paid) NessieTone.Success else if (overdue) NessieTone.Danger else NessieTone.Info,
    )
}
