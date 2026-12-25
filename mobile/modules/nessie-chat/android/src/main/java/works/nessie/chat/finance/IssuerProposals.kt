package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

private const val CONFIGURE = "finance.native.issuer.configure"

@Composable
internal fun IssuerProposals(read: IssuerRead, current: () -> Boolean, refresh: () -> Unit) {
    val session = read.session
    val target = session.uri.getQueryParameter("proposal")?.lowercase()
    FinanceProposalFeed(session, "native/issuer/proposals", session.issuer("title"), target, current, refresh,
        { accepts(session, it) }, { read.admin && (it.text("operation") == CONFIGURE || read.reference != null) },
        { session.issuer(if (it.text("operation") == CONFIGURE) "save" else "createSeries") }, { id ->
            val path = clientsQuery("/admin/finance", mapOf("section" to "issuer", "proposal" to id))
            if (current()) session.open(read.books.entities.path(path))
        }, refusal = { session.issuer("unavailable") }) { row, _ ->
        val review = row.obj("review")
        val command = review.obj("command")
        if (row.text("operation") == CONFIGURE) Details(session, IssuerForm.fields(command))
        else {
            NessieValueRow(session.issuerLabel("legalName"), review.text("issuerName").ifEmpty { session.issuer("missing") })
            NessieValueRow(session.issuerLabel("kind"), session.issuerOption("kind", command.text("kind")))
            NessieValueRow(session.issuerLabel("prefix"), command.text("prefix").ifEmpty { session.issuer("noPrefix") })
            NessieValueRow(session.issuerLabel("firstNumber"), command.text("firstNumber"))
        }
    }
}

private fun accepts(session: PageSession, row: JSONObject): Boolean {
    val operation = row.text("operation")
    val review = row.obj("review")
    val command = review.obj("command")
    val ref = if (operation == CONFIGURE) command.draftAt("configuration.reference") else command.obj("issuer")
    if (ref.text("teamId") != session.route.team || ref.text("organizationId") != session.route.organization ||
        !financeId(ref.text("issuerId")) || !financeId(command.text("ledgerId")) || !financeId(command.text("key")) ||
        command.optInt("contractVersion") != 1) return false
    if (operation == CONFIGURE) {
        return (review.isNull("previousVersionHash") || review.text("previousVersionHash").length == 64) &&
            !command.obj("configuration").isNull("business") &&
            ref.optLong("configurationVersion") == command.optLong("expectedConfigurationVersion") + 1L
    }
    return operation == "finance.native.series.create" && financeId(command.text("seriesId")) &&
        review.text("issuerConfigurationHash").length == 64 && issuerSeriesErrors(command).isEmpty()
}

@Composable
private fun Details(session: PageSession, fields: JSONObject) {
    val plain = listOf("legalName", "tradingName", "address1", "address2", "address3", "address4",
        "locality", "region", "postalCode", "vatFrom", "vatUntil", "contact", "ukFrom", "ukUntil")
    val choices = listOf("addressCountry", "country", "currency", "rules", "legalForm", "establishedCountry",
        "territory", "regime", "vatStatus", "vatEnd", "ukMethod", "ukEnd", "enterpriseSizeTier", "ukVatFxMethod")
    for (name in plain + IssuerForm.disclosures.drop(1) + IssuerForm.payment) {
        val value = fields.text(name)
        if (value.isNotEmpty() || name == "legalName") NessieValueRow(session.issuerLabel(name), value.ifEmpty { session.issuer("missing") })
    }
    for (name in choices) if (fields.text(name).isNotEmpty()) {
        NessieValueRow(session.issuerLabel(name), session.issuerOption(name, fields.text(name)))
    }
    for (name in listOf("registrations", "taxRegistrations")) {
        val numbers = fields.rows(name).joinToString(", ") { it.text("scheme") + " " + it.text("value") }
        NessieValueRow(session.issuerLabel(name), numbers.ifEmpty { session.issuer("missing") })
    }
}
