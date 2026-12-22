package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

private fun CommercialField.name(session: PageSession, value: String) = when {
    value.isEmpty() -> session.commercial("notRecorded")
    type == "country" -> Locale.Builder().setRegion(value).build().getDisplayCountry(session.copy.locale)
    type == "calendar" -> financeDay(value, session.copy.locale)
    type == "choice" -> session.commercial("options.$value")
    else -> value
}

@Composable
internal fun CommercialForm(
    session: PageSession, facts: CommercialFacts, step: Int, move: (Int) -> Unit, input: JSONObject,
    change: (JSONObject) -> Unit, enabled: Boolean, check: () -> Unit,
) {
    fun text(key: String) = session.commercial(key)
    val fields = input.obj("fields")
    val group = facts.groups[step]
    val complete = enabled && facts.series.any { it.id == fields.text("seriesId") } && group.all { it.valid(fields) }
    NessieSection(title = text(if (facts.credit) "creditTitle" else "invoiceTitle")) {
        if (step == 0) {
            NessieNotice(text(if (facts.credit) "supportedCredit" else "supportedInvoice"))
            NessieFormField(text("series"), isRequired = true) {
                NessieSelect(text("choose"), fields.text("seriesId"), { change(input.draftSet("fields.seriesId", it)) },
                    listOf(NessieOption("", text("choose"))) + facts.series.map {
                        NessieOption(it.id, it.text("prefix").ifEmpty { text("numberOnlySeries") })
                    }, enabled = enabled)
            }
        }
        NessieNotice(text("rawInputHint"))
        for (field in group) {
            if (!field.shown(fields)) continue
            val value = fields.text(field.key)
            val label = text("fields." + field.key)
            val required = !field.optional || field.key == "recipientTaxIdentifierValue"
            val edit = { next: String -> change(input.draftSet("fields." + field.key, next)) }
            if (field.type == "calendar") FinanceDayInput(session, label, value, edit, required, enabled)
            else NessieFormField(label, isRequired = required) {
                if (field.options.isEmpty()) NessieTextField(value, edit, label)
                else NessieSelect(text("choose"), value, edit, listOf(NessieOption("", text("choose"))) +
                    field.options.map { NessieOption(it, field.name(session, it)) }, enabled = enabled)
            }
        }
    }
    if (facts.credit && step == 0) CreditReductions(session, facts, input, change)
    NessieSection {
        if (step > 0) NessieButton(text("back"), { move(step - 1) }, enabled = enabled)
        if (step + 1 < facts.groups.size) NessieButton(text("next"), { move(step + 1) },
            variant = NessieButtonVariant.Primary, enabled = complete)
        else NessieButton(text("checkReview"), check, variant = NessieButtonVariant.Primary, enabled = complete)
    }
}

@Composable
private fun CreditReductions(session: PageSession, facts: CommercialFacts, input: JSONObject, change: (JSONObject) -> Unit) {
    val capacity = facts.capacity().orEmpty()
    NessieSection(title = session.commercial("reductionLines")) {
        NessieNotice(session.commercial("reductionHint"))
        for ((index, line) in facts.record.obj("content").rows("lines").withIndex()) {
            val id = line.text("lineId")
            val amount = capacity[id]?.takeIf { value -> value.any { it in '1'..'9' } } ?: continue
            val path = "lines.$index"
            val row = input.draftAt(path)
            val selected = row.optBoolean("selected")
            NessieNotice(session.commercial("remainingNet", "currency" to facts.currency, "amount" to amount),
                title = line.obj("description").text("value"))
            NessieSwitchRow(session.commercial("selectLine"), selected, {
                change(input.draftSet("$path.lineId", id).draftSet("$path.selected", it))
            })
            if (selected) {
                NessieTextField(row.text("netAmount"), { change(input.draftSet("$path.netAmount", it)) }, session.commercial("reductionNet"))
                NessieTextField(row.text("quantity"), { change(input.draftSet("$path.quantity", it)) }, session.commercial("quantity"))
            }
        }
    }
}

@Composable
internal fun DocumentAmounts(session: PageSession, calculation: JSONObject) {
    for (key in listOf("netAmount", "taxAmount", "grossAmount")) {
        NessieValueRow(session.commercial(key), financeAmount(calculation, session.copy.locale, calculation.text(key)))
    }
}

@Composable
internal fun CommercialSummary(
    session: PageSession, facts: CommercialFacts, fields: JSONObject, command: JSONObject, review: JSONObject,
) {
    fun text(key: String) = session.commercial(key)
    val content = facts.record.obj("content")
    @Composable fun party(key: String, value: String) = NessieValueRow(text(key), value.ifEmpty { text("notRecorded") })
    NessieSection(title = text(if (facts.credit) "creditTitle" else "invoiceTitle")) {
        party("issuer", facts.issuer.draftAt("configuration.business").text("legalName"))
        party("billTo", content.draftAt("billTo.commercial.legalName").text("value"))
        party("payer", content.draftAt("payer.commercial.legalName").text("value"))
        NessieNotice(text("immutableCommercial"))
        if (facts.credit) NessieNotice(session.commercial("originalInvoice", "number" to facts.record.text("number")))
        else NessieNotice(session.commercial("savedRevision", "revision" to facts.record.getLong("revision")))
        val day = if (facts.credit) command.text("issueDate") else content.obj("issueDate").text("value")
        party("fields.issueDate", financeDay(day, session.copy.locale))
        party("dueDate", financeDay(content.obj("dueDate").text("value"), session.copy.locale))
    }
    CommercialIssuer(session, facts.issuer)
    val calculation = review.obj("calculation")
    val lines = if (facts.credit) command.rows("lines") else calculation.rows("lines")
    NessieSection(title = text(if (facts.credit) "enteredReductions" else "reviewAmounts")) {
        for (row in lines) {
            val line = content.rows("lines").firstOrNull { it.text("lineId") == row.text("lineId") } ?: continue
            val quantity = if (facts.credit) row.text("quantity") else line.obj("quantity").text("value")
            NessieNotice(session.commercial("reviewQuantity", "quantity" to quantity), title = line.obj("description").text("value"))
            if (facts.credit) party("reductionNet", facts.currency + " " + row.text("netAmount"))
            else NessieNotice(session.commercial("lineNetGross", "currency" to facts.currency,
                "net" to row.text("netAmount"), "gross" to row.text("grossAmount")))
        }
        if (facts.credit) NessieNotice(text("creditEvaluationPending")) else DocumentAmounts(session, calculation)
    }
    NessieSection(title = text("reviewFacts")) {
        facts.series.firstOrNull { it.id == fields.text("seriesId") }?.let {
            party("series", it.text("prefix").ifEmpty { text("numberOnlySeries") })
        }
        for (field in facts.groups.flatten()) if (field.shown(fields)) {
            NessieValueRow(text("fields." + field.key), field.name(session, fields.text(field.key)))
        }
        NessieNotice(text("noCustomerAvailability"))
        if (facts.credit) NessieNotice(text("recognitionPending"))
    }
}

@Composable
private fun CommercialIssuer(session: PageSession, issuer: JSONObject) {
    val profile = issuer.obj("commercialProfile")
    val keys = listOf("legalForm", "issuerEstablishedCountryCode", "territory", "regime", "vatStatus",
        "vatStatusValidFrom", "vatStatusValidThrough", "issuerContact", "czechRegisterEntry")
    NessieSection(title = session.commercial("issuerFacts")) {
        NessieNotice(session.commercial("issuerFactsHint"))
        for ((index, key) in keys.withIndex()) {
            val type = if (index == 1) "country" else if (index < 5) "choice" else "text"
            val field = CommercialField(key, type, true, "")
            NessieValueRow(session.commercial("fields.$key"), field.name(session, profile.text(key)))
        }
        when (issuer.obj("configuration").text("issuingCountryCode")) {
            "GB" -> NessieNotice(session.commercial(if (profile.isNull("ukTaxPointBasis")) "datedTaxPointMissing" else "datedTaxPointRecorded"))
            "CZ" -> NessieNotice(session.commercial("responsibilityAdmission"))
        }
    }
}
