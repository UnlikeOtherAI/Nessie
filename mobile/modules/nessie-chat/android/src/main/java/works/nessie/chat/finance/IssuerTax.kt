package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal class IssuerLaw(fields: List<String>) {
    val code = fields[0]
    private val permission = fields[1].split(' ')
    /** "eInvoicingPdfAllowed 2027-01-01" becomes a mandate on that day. */
    val mandate get() = if (permission.size > 1 &&
        permission[1] <= SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(Date())) "eInvoicingMandate" else permission[0]
    val rate = fields[2]
    val reduced = fields[3]
    val example = fields[4]
    val register = fields[5]
    val years = fields[6]
    val note = fields[7]
    val basis = fields[8]
    val deadline = fields[9]
}

@Composable
internal fun IssuerTax(read: IssuerRead, journal: IssuerJournal, errors: Set<String>) {
    val session = read.session
    val code = journal.form.text("country")
    val spec = invoiceCountries.find { it.code == code }
    val law = issuerLaws.find { it.code == code }
    if (spec != null && law != null) Guidance(session, law, spec)
    NessieSection(title = session.issuer("countryAndRules")) {
        NessieNotice(session.issuer("countryHint"))
        val rules = mutableListOf("country", "currency", "establishedCountry", "territory", "rules", "regime")
        if (code == "FR" || journal.form.text("enterpriseSizeTier").isNotEmpty()) rules.add("enterpriseSizeTier")
        if (code == "GB" || journal.form.text("ukVatFxMethod").isNotEmpty()) rules.add("ukVatFxMethod")
        IssuerFields(read, journal, rules, errors)
        NessieNotice(session.issuer("supportedBounds"))
    }
    NessieSection(title = session.issuer("vat")) {
        NessieNotice(session.issuer("datedHint"))
        val until = if (journal.form.text("vatEnd") == "dated") listOf("vatUntil") else emptyList()
        IssuerFields(read, journal, listOf("vatStatus", "vatFrom", "vatEnd") + until, errors)
    }
    if (code == "GB" || journal.form.text("ukMethod").isNotEmpty()) NessieSection(title = session.issuer("ukTaxPoint")) {
        NessieNotice(session.issuer("ukHint"))
        IssuerFields(read, journal, listOf("ukMethod"), errors)
        if (journal.form.text("ukMethod").isNotEmpty()) {
            val until = if (journal.form.text("ukEnd") == "dated") listOf("ukUntil") else emptyList()
            IssuerFields(read, journal, listOf("ukFrom", "ukEnd") + until, errors)
        }
        val basis = journal.state.draftAt("base.commercialProfile.ukTaxPointBasis")
        NessieNotice(session.issuer(if (basis.isNull("evidenceReference")) "evidenceMissing" else "evidenceRetained"))
    }
}

@Composable
private fun Guidance(session: PageSession, law: IssuerLaw, spec: InvoiceCountry) {
    fun label(field: String) = session.issuer("jurisdiction.$field")
    val title = session.issuer("jurisdiction.title", "country" to session.issuerRegion(spec.code), "code" to spec.code)
    NessieSection(title = title) {
        NessieNotice(label(law.mandate))
        NessieValueRow(label("currency"), spec.currency)
        NessieValueRow(label("standardVat"), law.rate + "%")
        NessieValueRow(label("reducedVat"), law.reduced.ifEmpty { label("none") })
        NessieValueRow(label("vatIdentifier"), law.example)
        NessieValueRow(label("register"), law.register)
        NessieValueRow(label("retention"), session.issuer("jurisdiction.retentionYears", "years" to law.years))
        NessieNotice(law.note)
        NessieNotice(session.issuer("jurisdiction.legalBasis", "vatAct" to law.basis, "deadline" to law.deadline, "fx" to spec.rateSource))
    }
}

@Composable
internal fun IssuerSeries(read: IssuerRead, journal: IssuerJournal, errors: Set<String>) {
    val session = read.session
    NessieSection(title = session.issuer("seriesTitle")) {
        NessieNotice(session.issuer("seriesCoverage"))
        if (read.setup.series.isEmpty()) NessieEmptyState(session.issuer("noSeries"))
        for (row in read.setup.series) {
            val kind = session.issuerOption("kind", row.text("kind"))
            NessieValueRow(kind, row.text("prefix").ifEmpty { session.issuer("noPrefix") })
            if (read.setup.issuer?.obj("configuration")?.text("issuingCountryCode") == "BG") {
                val next = row.text("nextNumber").toLongOrNull()
                val first = row.text("firstNumber").toLongOrNull()
                if (next != null && first != null && first > 0 && next >= first)
                    NessieValueRow(session.issuer("seriesIssuedCount"), (next - first).toString())
            } else NessieValueRow(session.issuer("nextNumber"), row.text("nextNumber"))
        }
    }
    NessieSection(title = session.issuer("createSeries")) {
        when {
            read.reference == null -> NessieNotice(session.issuer("configureFirst"))
            !read.admin -> NessieNotice(session.issuer("seriesDenied"))
            else -> {
                NessieNotice(session.issuer("seriesHint"))
                IssuerFields(read, journal, listOf("kind", "prefix", "firstNumber"), errors, series = true)
            }
        }
    }
}
