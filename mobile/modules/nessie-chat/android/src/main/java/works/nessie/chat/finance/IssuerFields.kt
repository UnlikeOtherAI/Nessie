package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

internal fun PageSession.issuer(key: String, vararg args: Pair<String, Any?>) = finance("financeNativeIssuer.$key", *args)

internal fun PageSession.issuerRegion(code: String): String = if (code.matches(Regex("[A-Z]{2}"))) {
    Locale.Builder().setRegion(code).build().getDisplayCountry(copy.locale)
} else code

internal fun PageSession.issuerLabel(key: String): String {
    val style = IssuerForm.switches + listOf("template", "logoSize", "logoPlacement", "paperSize", "accentColor", "documentLocale")
    return issuer((if (key in style) "appearance." else "fields.") + key)
}

internal fun PageSession.issuerOption(key: String, value: String): String = when {
    value.isEmpty() -> issuer("missing")
    key in listOf("country", "addressCountry", "establishedCountry") -> issuerRegion(value)
    key in listOf("currency", "paperSize") -> value
    key == "documentLocale" -> Locale.forLanguageTag(value).getDisplayName(copy.locale)
    key == "rules" && value != "retained" -> {
        val newer = value.startsWith("v2:")
        val code = value.takeLast(2)
        val dates = issuerRuleDates.getValue(if (newer) "v2" else "v1").split(' ').map { financeDay(it, copy.locale) }
        issuer(if (newer) "countryRules" else "options.rules.$code",
            "country" to issuerRegion(code), "code" to code, "from" to dates.first(), "through" to dates.last())
    }
    key == "template" -> issuer("appearance.templates.$value")
    key == "logoPlacement" -> issuer("appearance.placements.$value")
    key == "logoSize" -> issuer("appearance.sizes.$value")
    else -> issuer("options.$key.$value")
}

private fun IssuerRead.options(key: String, values: String, model: JSONObject): List<NessieOption<String>> {
    val saved = model.text(key)
    val bound = entity?.text("countryCode").orEmpty()
    val choices = values.split(' ').filter {
        key != "rules" || it == saved || (it != "retained" && (bound.isEmpty() || it.endsWith(bound)))
    }
    return buildList {
        if (key == "documentLocale") {
            val locale = invoiceCountries.find { it.code == model.text("country") }?.locale ?: "en-GB"
            add(NessieOption("", session.issuer("appearance.localeDefault", "locale" to locale)))
        } else if (key !in listOf("template", "logoPlacement", "logoSize", "paperSize")) {
            add(NessieOption("", session.issuer("missing")))
        }
        if (saved.isNotEmpty() && saved !in choices) add(NessieOption(saved, session.issuer("retainedUnsupported") + " · " + saved))
        for (value in choices) add(NessieOption(value, session.issuerOption(key, value)))
    }
}

/** The web's accent presets. */
private val issuerAccents = listOf("#152235", "#0F4C81", "#0D6E52", "#7C2D12", "#4C1D95", "#1F2937")

@Composable
internal fun IssuerFields(read: IssuerRead, journal: IssuerJournal, keys: List<String>, errors: Set<String> = emptySet(),
    series: Boolean = false) {
    val session = read.session
    val model = if (series) journal.state.obj("series") else journal.form
    for (name in keys) key(name) {
        val label = session.issuerLabel(name)
        val locked = when (name) {
            "ukMethod" -> journal.state.draftAt("base.commercialProfile.ukTaxPointBasis").isNull("evidenceReference")
            "country", "establishedCountry", "currency" -> read.entity != null
            else -> false
        }
        val enabled = read.admin && journal.editable && !locked
        val change: (String) -> Unit = { value ->
            val fields = if (name == "country") issuerCountryDefaults(value) else mapOf(name to value)
            if (enabled) journal.change(read, fields, series)
        }
        val choices = issuerOptions[name]
        val value = model.text(name)
        when (name) {
            "ukFrom", "ukUntil", "vatFrom", "vatUntil" ->
                FinanceDayInput(session, label, value, change, required = name != "vatFrom", enabled = enabled)
            in IssuerForm.switches, "inLiquidation", "fTaxApproved" ->
                NessieSwitchRow(label, model.optBoolean(name), { if (enabled) journal.change(read, mapOf(name to it)) },
                    lockedReason = if (enabled) null else session.issuer(if (read.admin) "loading" else "viewOnly"))
            else -> NessieFormField(label) {
                if (name == "accentColor") {
                    NessieColorPicker(label, value.ifEmpty { "#152235" }, change,
                        swatches = issuerAccents.map { NessieSwatch(it, it) }, enabled = enabled)
                } else if (name in setOf("paymentInstructions", "defaultTerms", "footerNote"))
                    NessieTextArea(value, change, label, enabled = enabled)
                else if (choices == null) NessieTextField(value, change, label, enabled = enabled)
                else NessieSelect(label, value, change, read.options(name, choices, model), enabled = enabled)
            }
        }
        if (name in errors) NessieNotice(session.issuer("invalidField"))
    }
}

private fun IssuerJournal.commercial(): List<String> {
    val code = form.text("country")
    val disclosures = issuerCountries.find { it.code == code }?.disclosures.orEmpty()
    return buildList {
        addAll(listOf("contact", "phone", "website", "registerEntry"))
        for (name in listOf("placeOfRegistration", "managingDirectors", "shareCapital", "taxOffice",
            "latePaymentTerms", "soleShareholderNotice")) {
            if (name in disclosures || form.text(name).isNotEmpty() || (name == "placeOfRegistration" && code == "GB")) add(name)
        }
        if (form.text("vatStatus") == "non_registered" || form.text("smallBusinessExemptionNotice").isNotEmpty()) {
            add("smallBusinessExemptionNotice")
        }
        if (code == "SE" || form.optBoolean("fTaxApproved")) add("fTaxApproved")
        add("inLiquidation")
    }
}

@Composable
internal fun IssuerIdentity(read: IssuerRead, journal: IssuerJournal, errors: Set<String>) {
    val session = read.session
    NessieSection(title = session.issuer("identity")) {
        IssuerFields(read, journal, listOf("legalName", "tradingName", "legalForm", "address1", "address2", "address3",
            "address4", "locality", "region", "postalCode", "addressCountry"), errors)
    }
    for (name in listOf("registrations", "taxRegistrations")) Registrations(read, journal, name, name in errors)
    NessieSection(title = session.issuer("commercial")) { IssuerFields(read, journal, journal.commercial(), errors) }
}

@Composable
private fun Registrations(read: IssuerRead, journal: IssuerJournal, name: String, invalid: Boolean) {
    val session = read.session
    val editable = read.admin && journal.editable
    fun edit(change: (MutableList<JSONObject>) -> Unit) {
        val rows = journal.form.rows(name).toMutableList()
        change(rows)
        journal.change(read, mapOf(name to JSONArray(rows)))
    }
    NessieSection(title = session.issuerLabel(name)) {
        val rows = journal.form.rows(name)
        rows.forEachIndexed { index, row ->
            val number = "number" to index + 1
            for (part in listOf("scheme", "value")) {
                val label = session.issuer("registration.$part", number)
                NessieFormField(label) {
                    NessieTextField(row.text(part), { value ->
                        edit { if (index in it.indices) it[index] = it[index].draftSet(part, value) }
                    }, label, enabled = editable)
                }
            }
            if (read.admin) NessieButton(session.issuer("registration.remove", number), {
                edit { if (index in it.indices) it.removeAt(index) }
            }, enabled = editable)
        }
        if (invalid) NessieNotice(session.issuer("invalidField"))
        if (read.admin && rows.size < 20) NessieButton(session.issuer("registration.add"), {
            edit { it.add(JSONObject().put("scheme", "").put("value", "")) }
        }, enabled = editable)
    }
}
