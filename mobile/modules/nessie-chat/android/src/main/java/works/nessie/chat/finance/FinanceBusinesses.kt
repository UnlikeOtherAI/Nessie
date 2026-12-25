package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.text.Collator
import java.util.Locale

internal fun PageSession.business(key: String, vararg values: Pair<String, Any?>) = finance("entities.$key", *values)

private fun businessFailure(error: Exception): String = "entities.errors." + when ((error as? PageFailure)?.code) {
    "HTTP_404" -> "notFound"
    "HTTP_409" -> "conflict"
    "HTTP_400", "HTTP_422" -> "invalid"
    "HTTP_401", "HTTP_403" -> "denied"
    else -> "unavailable"
}

@Composable
internal fun FinanceBusinesses(session: PageSession) {
    val actions = rememberActions()
    var adding by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    val enabled = actions.busy == null
    FinanceScreen(session, session.business("title"), actions) {
        FinanceSettingsTabs(session, "entities") { session.active() && actions.busy == null }
        if (!enabled) NessieSpinner(label = session.finance("cash.loading"))
        if (notice.isNotEmpty()) NessiePageMargin { NessieNotice(session.business("status.$notice")) }
        FinanceRead(session, actions, {
            val page = session.financeRead("entities")
            session.financeEntities(page).rows to page.text("defaultEntityId")
        }, failureKey = ::businessFailure) { (rows, default), current ->
            fun save(id: String, body: JSONObject, status: String) {
                if (!current() || actions.busy != null) return
                notice = ""
                actions.submitRecovering(id, { session.finance(businessFailure(it)) }) {
                    if (!current()) return@submitRecovering
                    val path = "$FINANCE_API/entities" + if (id.isEmpty()) "" else "/$id"
                    val result = session.exchange(path, if (id.isEmpty()) "POST" else "PATCH", body).getJSONObject("data")
                    if (!current()) return@submitRecovering
                    require(result.text("organizationId") == session.route.organization && result.text("teamId") == session.route.team &&
                        financeId(result.id) && (id.isEmpty() || result.id == id))
                    if (id.isEmpty()) adding = false
                    notice = status
                    actions.refresh()
                }
            }
            NessieSection(title = session.business("title")) {
                NessieNotice(session.business("intro"))
                if (!adding) NessieButton(session.business("actions.add"), {
                    notice = ""
                    actions.clearError()
                    adding = true
                }, variant = NessieButtonVariant.Primary, enabled = enabled)
                if (rows.isEmpty()) NessieEmptyState(session.business("empty"))
            }
            if (adding) BusinessForm(session, rows.isEmpty(), enabled, { save("", it, "created") }) {
                adding = false
                actions.clearError()
                notice = ""
            }
            for (row in rows) key(row.id) {
                val primary = row.optBoolean("isDefault") || row.id == default
                BusinessRow(session, row, primary, enabled, current) { field, status ->
                    save(row.id, JSONObject().put(field, true), status)
                }
            }
        }
    }
}

@Composable
private fun BusinessRow(
    session: PageSession, row: JSONObject, primary: Boolean, enabled: Boolean, current: () -> Boolean, update: (String, String) -> Unit,
) {
    val leave = financeLeave()
    val title = row.text("name") + if (primary) " · " + session.business("defaultBadge") else ""
    val kind = session.business("kinds." + row.text("entityKind"))
    NessieSection(title = title) {
        NessieValueRow(kind, row.text("countryCode") + " · " + row.text("currency"))
        if (row.text("legalForm").isNotEmpty()) NessieValueRow(session.business("fields.legalForm"), row.text("legalForm"))
        if (row.text("vatNumber").isNotEmpty()) NessieNotice(session.business("vatLabel", "number" to row.text("vatNumber")))
        NessieListRow(session.business("actions.invoiceSettings"), accessory = NessieRowAccessory.Chevron, onClick = {
            leave { if (enabled && current()) session.open("/admin/finance?section=issuer&entityId=" + row.id) }
        })
        NessieListRow(session.compliance("actions.entityCalendar"), accessory = NessieRowAccessory.Chevron, onClick = {
            leave { if (enabled && current()) session.open("/finance/live/compliance?entityId=" + row.id) }
        })
        if (!primary) NessieButton(session.business("actions.setDefault"), { update("isDefault", "defaultUpdated") }, enabled = enabled)
        NessieButton(session.business("actions.archive"), { update("archived", "archived") }, enabled = enabled)
    }
}

private val optionalBusinessFields = listOf("legalForm", "companyRegistrationNumber", "vatNumber", "taxId")
private val businessKinds = listOf("company", "sole_trader", "partnership", "personal")

internal fun businessCountries(locale: Locale): List<NessieOption<String>> {
    val order = Collator.getInstance(locale)
    return invoiceCountries.map { country ->
        val region = Locale.Builder().setRegion(country.code).build().getDisplayCountry(locale)
        country.code to (region + " (" + country.code + ")")
    }.sortedWith { left, right -> order.compare(left.second, right.second) }.map { NessieOption(it.first, it.second) }
}

@Composable
private fun BusinessForm(session: PageSession, first: Boolean, enabled: Boolean, save: (JSONObject) -> Unit, cancel: () -> Unit) {
    val values = remember { mutableStateMapOf<String, String>() }
    var kind by remember { mutableStateOf("company") }
    var country by remember { mutableStateOf("GB") }
    var registered by remember { mutableStateOf(false) }
    var primary by remember { mutableStateOf<Boolean?>(null) }
    var problem by remember { mutableStateOf("") }
    FinanceUnsaved(values.values.any { it.isNotEmpty() } || kind != "company" || country != "GB" || registered ||
        primary != null)
    val currency = values["currency"] ?: invoiceCountries.first { it.code == country }.currency
    val countries = remember(session.copy.locale) { businessCountries(session.copy.locale) }
    fun submit() {
        val fields = values.mapValues { it.value.trim() }
        val name = fields["name"].orEmpty()
        val code = currency.trim().uppercase(Locale.ROOT)
        problem = when {
            name.isEmpty() -> "validation.nameRequired"
            !code.matches(Regex("[A-Z]{3}")) -> "validation.currencyInvalid"
            name.length > 160 || optionalBusinessFields.any { fields[it].orEmpty().length > 80 } -> "errors.invalid"
            else -> ""
        }
        if (problem.isNotEmpty()) return
        val body = JSONObject().put("name", name).put("entityKind", kind).put("countryCode", country).put("currency", code)
            .put("vatRegistered", registered).put("isDefault", primary ?: first).put("fiscalYearStartMonth", 1)
            .put("fiscalYearStartDay", 1).put("reportingTimezone", "UTC")
        for (key in optionalBusinessFields) fields[key]?.takeIf { it.isNotBlank() }?.let { body.put(key, it) }
        save(body)
    }
    @Composable fun field(key: String, required: Boolean = false) {
        val label = session.business("fields.$key")
        NessieFormField(label, isRequired = required) {
            val value = if (key == "currency") currency else values[key].orEmpty()
            NessieTextField(value, {
                values[key] = it
                if (key == "vatNumber" && it.isNotBlank()) registered = true
            }, label, enabled = enabled)
        }
    }
    NessieSection(title = session.business("addTitle")) {
        field("name", true)
        val region = session.business("fields.country")
        NessieFormField(region, isRequired = true) {
            NessieSelect(region, country, { country = it }, countries, enabled = enabled)
        }
        val type = session.business("fields.kind")
        NessieFormField(type, isRequired = true) {
            NessieSelect(type, kind, { kind = it }, businessKinds.map { NessieOption(it, session.business("kinds.$it")) }, enabled = enabled)
        }
        field("currency", true)
        field("legalForm")
        field("companyRegistrationNumber")
        NessieSwitchRow(session.business("fields.vatRegistered"), registered, { if (enabled) registered = it })
        field("vatNumber")
        field("taxId")
        NessieSwitchRow(session.business("fields.isDefault"), primary ?: first, { if (enabled) primary = it })
        if (problem.isNotEmpty()) NessieNotice(session.business(problem))
        NessieButton(session.business("actions.save"), ::submit, variant = NessieButtonVariant.Primary, enabled = enabled)
        NessieButton(session.finance("cancel"), cancel, enabled = enabled)
    }
}
