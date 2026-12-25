package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

private val addressLimits =
    mapOf("customerName" to 160, "street" to 255, "city" to 100, "region" to 100, "postalCode" to 32)

internal fun orgAddressLine(session: AdminSession, row: JSONObject): String =
    listOf(row.text("street"), row.text("city"), row.text("postalCode"),
        OrgPhones.country(session, row.text("country"))).filter(String::isNotEmpty).joinToString(", ")

/** A new address while it is typed and sent. */
private class NewAddress {
    var creating by mutableStateOf(false)
    var attempted by mutableStateOf(false)
    var typed by mutableStateOf(emptyMap<String, String>())

    /** The address sent under [request] while its outcome is not known. A retry repeats it. */
    var held: Map<String, String>? = null
        private set
    private var request = UUID.randomUUID().toString()
    var offered: Map<String, String>? = null

    fun field(name: String): String = typed[name].orEmpty().trim()

    fun body(): JSONObject {
        val address = held ?: typed
        held = address
        return JSONObject(address).put("idempotencyKey", request)
    }

    /** The next save is a new request rather than a repeat. */
    fun settle() {
        held = null
        request = UUID.randomUUID().toString()
    }
}

/**
 * A business address the provider accepts, chosen or added. [restriction] is `any`, or an address in
 * (`local`) or outside (`foreign`) the number's country. [takesFirst] takes the first fitting address
 * without asking, rather than only a lone one. [office] is the registered office, when the register knows it.
 */
@Composable
internal fun OrgPhoneAddress(
    desk: OrgPhoneDesk, application: JSONObject, business: JSONObject, value: String,
    restriction: String = "any", label: String? = null, takesFirst: Boolean = false,
    office: Map<String, String>? = null, defaultCountry: String = "", choose: (String) -> Unit,
) {
    val session = desk.session
    val action = rememberOrgAction(application.id)
    val form = remember(application.id) { NewAddress() }
    val own = application.text("country")
    fun fits(country: String) = when (restriction) {
        "local" -> country == own
        "foreign" -> country != own
        else -> true
    }
    val addresses = business.rows("addresses")
    val usable = addresses.filter { it.text("state") == "ready" && fits(it.text("country")) }
    val preferred = if (usable.size == 1 || takesFirst) usable.firstOrNull()?.id else null
    LaunchedEffect(office, preferred) {
        // A fitting address is used without asking. Otherwise the registered office starts a new one.
        if (value.isNotEmpty()) return@LaunchedEffect
        if (preferred != null) choose(preferred)
        else if (office != null && form.offered != office && form.held == null && fits(office["country"].orEmpty())) {
            form.offered = office
            form.typed = office
            form.creating = true
        }
    }
    val rule = when (restriction) {
        "local" -> session.adminText("sms.addressRequirement.local")
        "foreign" -> session.adminText("sms.addressRequirement.foreign")
        else -> session.adminText("sms.addressRequirement.any")
    }
    NessieSection(footer = rule) {
        OrgPickRow(session, label ?: session.adminText("sms.numberAddress"), value,
            usable.map { NessieOption(it.id, orgAddressLine(session, it)) },
            empty = session.adminText("sms.selectAddress"), choose = choose)
    }
    if (form.creating) AddressForm(desk, application.id, form, action, rule, ::fits, choose)
    else OrgButton(session.adminText("sms.addBusinessAddress")) {
        form.attempted = false
        if (form.typed.isEmpty()) {
            val ready = addresses.firstOrNull { it.text("state") == "ready" }?.text("country").orEmpty()
            val countries = listOf(defaultCountry.takeIf(::fits).orEmpty(), business.text("country"), ready)
            form.typed = mapOf("customerName" to business.text("name"), "street" to business.text("address"),
                "city" to business.text("city"), "region" to "", "postalCode" to business.text("postalCode"),
                "country" to (countries.firstOrNull(String::isNotEmpty) ?: own))
        }
        form.creating = true
    }
    OrgProblem(session, action)
    for (row in addresses) {
        val operation = row.text("operationId")
        val state = row.text("state")
        if (operation.isNotEmpty() && (state == "dispatching" || state == "uncertain")) key(operation) {
            OrgPhoneOperation(desk, orgBody("id" to operation, "state" to state, "kind" to "address"))
        }
    }
}

@Composable
private fun AddressForm(
    desk: OrgPhoneDesk, applicationId: String, form: NewAddress, action: OrgAction, rule: String,
    fits: (String) -> Boolean, choose: (String) -> Unit,
) {
    val session = desk.session
    val country = form.field("country")
    for ((name, limit) in addressLimits) key(name) {
        val missing = form.attempted && form.field(name).isEmpty()
        OrgField(session.adminText("sms.addressFields.${name}"), form.typed[name].orEmpty(),
            { form.typed = form.typed + (name to it) }, required = true,
            error = if (missing) session.adminText("common.required") else null, limit = limit)
    }
    NessieSection {
        OrgPickRow(session, session.adminText("sms.addressFields.country"), country,
            remember(session.page.copy) { OrgPhones.countries(session) },
            empty = session.adminText("sms.selectCountry")) { form.typed = form.typed + ("country" to it) }
    }
    if (form.attempted && !fits(country)) OrgNote(rule, NessieTone.Danger)
    OrgButton(session.adminText("sms.saveAddress"), loading = action.busy) {
        form.attempted = true
        if (country.length == 2 && fits(country) && addressLimits.keys.all { form.field(it).isNotEmpty() }) {
            saveAddress(desk, applicationId, form, action, choose)
        }
    }
    OrgButton(session.adminText("sms.cancelAddress"), enabled = !action.busy) {
        form.attempted = false
        form.creating = false
    }
}

private fun saveAddress(
    desk: OrgPhoneDesk, applicationId: String, form: NewAddress, action: OrgAction, choose: (String) -> Unit,
) {
    val session = desk.session
    val body = form.body()
    val sent = form.held
    fun refused(error: Throwable): String {
        if (error.orgCode in setOf("ADDRESS_REFUSED", "VALIDATION_ERROR")) form.settle()
        return OrgPhones.message(session, error)
    }
    action.run("address", ::refused) {
        val made = desk.act("applications/" + segment(applicationId) + "/addresses", body)
        val state = made.text("state")
        // Anything else is still on its way: the same request stays ready to be repeated.
        if (state == "ready" || state == "failed") {
            form.settle()
            if (state == "failed" || made.id.isEmpty()) {
                throw PageFailure("ADDRESS_FAILED", orgBody("message" to session.adminText("sms.operationFailed")))
            }
            choose(made.id)
            if (form.typed == sent) {
                form.typed = emptyMap()
                form.creating = false
            }
        }
    }
}
