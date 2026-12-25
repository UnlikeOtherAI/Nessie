package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Numbers on offer for an approved application, those ticked, and what buying them has come to. */
private class PhonePurchase(val desk: OrgPhoneDesk, private val applicationId: String) {
    var stock by mutableStateOf<JSONObject?>(null)
        private set
    var reading by mutableStateOf(false)
        private set
    var unread by mutableStateOf(false)
        private set
    var attempt by mutableIntStateOf(0)
    var searched by mutableStateOf("")
    var preferred by mutableStateOf<String?>(null)

    /** null until somebody ticks: until then the first number offered is ticked for them. */
    var ticks by mutableStateOf<List<String>?>(null)
    var names by mutableStateOf(emptyMap<String, String>())
    var addressId by mutableStateOf("")
    var buying by mutableStateOf(false)
        private set
    var refusal by mutableStateOf<Pair<String, Exception>?>(null)
    var now by mutableStateOf(Date())

    /** One key per number, kept while its request is the same, so a retry never buys it twice. */
    private val keys = mutableMapOf<String, OrgRequestKey>()

    suspend fun read() {
        reading = true
        val digits = if (searched.isEmpty()) "" else "&digits=$searched"
        try {
            stock = desk.session.get(OrgPhones.BASE + "applications/" + segment(applicationId) +
                "/inventory?allowCalls=false" + digits)
            unread = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            unread = true
        }
        now = Date()
        reading = false
    }

    fun ticked(available: List<JSONObject>): List<String> {
        val offered = available.map { it.text("number") }
        val asked = ticks
        val present = asked.orEmpty().filter { it in offered }
        return if (present.isNotEmpty() || asked?.isEmpty() == true) present else offered.take(1)
    }

    /**
     * Pressing the button that states the price accepts it for every ticked number. Answers with the payments
     * begun and the numbers that were added without one.
     */
    suspend fun buy(chosen: List<JSONObject>, quote: JSONObject, calls: Boolean): Pair<List<String>, List<String>> {
        val begun = mutableListOf<String>()
        val added = mutableListOf<String>()
        val expiry = parseTime(quote.text("expiresAt"))
        if (buying || expiry == null || !expiry.after(Date())) {
            now = Date()
            return begun to added
        }
        buying = true
        refusal = null
        try {
            for (row in chosen) {
                val number = row.text("number")
                try {
                    val made = purchase(row, quote.id, calls)
                    val operation = made.text("operationId")
                    if (operation.isNotEmpty() && made.text("paymentState").isNotEmpty()) begun += operation
                    else if (made.id.isNotEmpty()) added += made.id
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    refusal = number to error
                    // The offer is out of date once somebody else has taken a number.
                    if (error.orgCode == "NUMBER_UNAVAILABLE") attempt++
                    break
                }
            }
        } finally {
            buying = false
        }
        return begun to added
    }

    private suspend fun purchase(row: JSONObject, quoteId: String, calls: Boolean): JSONObject {
        val number = row.text("number")
        val name = names[number].orEmpty().trim().ifEmpty { number }
        val address = if (row.text("addressRequirements") == "none") "" else addressId
        val texts = row.optBoolean("sms")
        val request = keys.getOrPut(number) { OrgRequestKey() }.of(name, quoteId, address, texts, calls)
        return desk.act("applications/" + segment(applicationId) + "/purchase", orgBody("number" to number,
            "name" to name, "description" to "", "quoteId" to quoteId, "addressId" to address.ifEmpty { null },
            "allowCalls" to false, "requireSms" to texts, "requireVoice" to calls, "idempotencyKey" to request))
    }

    /** Back to choosing, with nothing chosen. */
    fun restart() {
        ticks = null
        names = emptyMap()
        keys.clear()
        refusal = null
        attempt++
    }
}

/**
 * Choosing numbers for an approved application at a stated monthly price, then paying for each.
 * [requestedUse] is the use chosen among everything on offer; null lets this page offer the choice itself.
 */
@Composable
internal fun OrgPhonePurchase(
    desk: OrgPhoneDesk, application: JSONObject, business: JSONObject, requestedUse: String?,
    operations: List<String>, onOperations: (List<String>) -> Unit, back: () -> Unit,
) {
    val session = desk.session
    val state = remember(desk) { PhonePurchase(desk, application.id) }
    val refusal = state.refusal
    val paying = operations.ifEmpty {
        if (refusal == null && !state.buying) heldPayments(desk, application, state.ticks) else emptyList()
    }
    fun open(added: List<String>) =
        session.open("/admin/phone-numbers" + (added.singleOrNull()?.let { "/" + segment(it) }.orEmpty()))
    LaunchedEffect(state.searched, state.attempt, paying.isEmpty()) { if (paying.isEmpty()) state.read() }
    if (refusal != null) Refused(session, refusal.first, refusal.second)
    when {
        application.text("status") != "approved" ->
            OrgNote(session.adminText("sms.approvalBeforePurchase"), NessieTone.Warning)
        paying.isNotEmpty() -> key(paying) {
            LaunchedEffect(Unit) { if (operations.isEmpty()) onOperations(paying) }
            OrgPhonePayments(desk, paying) { added ->
                if (added.isNotEmpty()) open(added)
                else {
                    onOperations(emptyList())
                    state.restart()
                }
            }
        }
        state.unread && state.stock == null -> NessieErrorState(session.adminText("sms.loadFailed"),
            layout = NessieStateLayout.Inline, onRetry = { state.attempt++ })
        else -> Choosing(state, application, business, requestedUse, back) { begun, added ->
            if (begun.isNotEmpty()) onOperations(begun)
            else if (added.isNotEmpty() && state.refusal == null) open(added)
        }
    }
}

/** Payments begun for this application and not settled. */
private fun heldPayments(desk: OrgPhoneDesk, application: JSONObject, ticks: List<String>?): List<String> =
    desk.numbers.filter {
        val operation = it.obj("operation")
        val status = it.text("status")
        val state = operation.text("state")
        it.text("applicationId") == application.id && operation.text("kind") == "acquire" &&
            (status == "setup" || (status == "unacquired" && state != "failed")) &&
            (ticks.isNullOrEmpty() || it.text("number") in ticks) && state != "cancelled" && state != "succeeded"
    }.map { it.obj("operation").id }

@Composable
private fun Refused(session: AdminSession, number: String, error: Exception) {
    val words = session.adminText("sms.numberNotAdded", "number" to number,
        "reason" to OrgPhones.reason(session, error))
    val code = error.orgCode
    OrgNote(if (code.isEmpty()) words
        else words + "\n" + session.adminText("sms.errors.codeLabel", "code" to code), NessieTone.Danger)
}

@Composable
private fun Choosing(
    state: PhonePurchase, application: JSONObject, business: JSONObject, requestedUse: String?, back: () -> Unit,
    bought: (List<String>, List<String>) -> Unit,
) {
    val desk = state.desk
    val session = desk.session
    val scope = rememberCoroutineScope()
    var digits by remember { mutableStateOf(state.searched) }
    val choice = OrgPhoneChoice.of(state.stock?.rows("numbers").orEmpty().filter {
        it.text("country") == application.text("country") && it.text("numberType") == application.text("numberType")
    }, requestedUse ?: state.preferred)
    // A use the application's own numbers no longer offer leaves nothing to choose.
    val available = if (requestedUse == null || choice.use == requestedUse) choice.numbers else emptyList()
    val ticked = state.ticked(available)
    val chosen = available.filter { it.text("number") in ticked }
    val needing = chosen.filter { it.text("addressRequirements") != "none" }
    if (requestedUse == null) {
        OrgPhoneUse(session, choice, choice.numbers.any { it.isNull("voice") }) { state.preferred = it }
    }
    OrgField(session.adminText("sms.digitsToInclude"), digits, { typed -> digits = typed.filter { it in '0'..'9' } },
        placeholder = session.adminText("sms.digitsPlaceholder"), limit = 10,
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Number))
    OrgButton(if (digits.isEmpty()) session.adminText("sms.showDifferentNumbers")
        else session.adminText("sms.findNumbersWith", "digits" to digits), loading = state.reading,
        enabled = digits.length != 1 && !state.buying) {
        state.refusal = null
        if (digits == state.searched) state.attempt++ else state.searched = digits
    }
    if (state.reading) NessieSpinner(label = session.adminText("sms.readingNumbers"))
    else if (available.isEmpty()) NessieEmptyState(if (state.searched.isEmpty()) session.adminText("sms.noInventory")
        else session.adminText("sms.noNumbersWithDigits"), icon = NessieIconName.Phone)
    else AvailableNumbers(state, available, ticked)
    val first = needing.firstOrNull()
    if (first != null) OrgPhoneAddress(desk, application, business, state.addressId,
        restriction = first.text("addressRequirements"), takesFirst = true) { state.addressId = it }
    val ready = isAddressReady(business, application.text("country"), state.addressId, needing)
    Price(state, application, chosen.size, choice.use, ready) { quote ->
        scope.launch {
            val (begun, added) = state.buy(chosen, quote, calls = choice.use != "voiceTextsOnly")
            bought(begun, added)
        }
    }
    OrgButton(session.adminText("sms.back"), enabled = !state.buying, onClick = back)
}

@Composable
private fun AvailableNumbers(state: PhonePurchase, available: List<JSONObject>, ticked: List<String>) {
    val session = state.desk.session
    NessieSection(title = session.adminText("sms.availableNumbers")) {
        for (row in available) key(row.text("number")) {
            val number = row.text("number")
            val isOn = number in ticked
            NessieChoiceRow(number, isOn, { state.ticks = if (isOn) ticked - number else ticked + number },
                kind = NessieChoiceKind.Multiple, enabled = !state.buying)
        }
    }
    for (number in ticked) key(number) {
        OrgField(session.adminText("sms.numberNameFor", "number" to number), state.names[number].orEmpty(),
            { state.names = state.names + (number to it) },
            placeholder = session.adminText("sms.numberNameOptional"), limit = 80)
    }
}

/** One address serves every chosen number that needs one. */
private fun isAddressReady(
    business: JSONObject, country: String, addressId: String, needing: List<JSONObject>,
): Boolean {
    if (needing.isEmpty()) return true
    val address = business.rows("addresses").firstOrNull { it.id == addressId && it.text("state") == "ready" }
        ?: return false
    val domestic = address.text("country") == country
    return needing.all {
        when (it.text("addressRequirements")) {
            "local" -> domestic
            "foreign" -> !domestic
            else -> true
        }
    }
}

@Composable
private fun Price(
    state: PhonePurchase, application: JSONObject, count: Int, use: String?, ready: Boolean, buy: (JSONObject) -> Unit,
) {
    val session = state.desk.session
    val stock = state.stock
    val issue = stock?.text("quotationIssue").orEmpty()
    val offered = stock?.text("quotation") == "available"
    val quote = stock?.optJSONObject("monthlyQuote")?.takeIf {
        it.text("direction") == "monthly" && it.text("country") == application.text("country") &&
            it.text("numberType") == application.text("numberType")
    }
    val expiresAt = quote?.text("expiresAt").orEmpty()
    val expiry = parseTime(expiresAt)
    val expired = expiry != null && !expiry.after(state.now)
    LaunchedEffect(expiresAt) {
        if (expiry != null) {
            delay(maxOf(0L, expiry.time - System.currentTimeMillis()) + 500)
            state.now = Date()
        }
    }
    if ("BILLING_REGION_REQUIRED" in listOf(issue, state.refusal?.second?.orgCode)) {
        OrgNote(session.adminText("sms.regionNeeded"), NessieTone.Warning)
        OrgBillingRegion(session, asksOnly = true) {
            state.refusal = null
            state.attempt++
        }
    } else if (stock != null) {
        OrgNote(when {
            issue == "NUMBER_TYPE_PRICE_REQUIRED" -> session.adminText("sms.numberTypePriceMissing")
            stock.text("quotation") == "unavailable" -> session.adminText("sms.quotationUnavailable")
            quote == null -> session.adminText("sms.pricingUnavailable")
            expired -> session.adminText("sms.quoteExpired")
            else -> session.adminText("sms.monthlyFinalPrice", "price" to OrgPhones.money(session, quote))
        }, if (offered && quote != null && !expired) NessieTone.Info else NessieTone.Warning)
    }
    if (offered && quote != null && !expired) {
        if (use != "voiceOnly") NessiePageMargin {
            NessieText(session.adminText("sms.smsPerMessage"), role = NessieTextRole.Footnote,
                color = NessieColorRole.InkMuted)
        }
        OrgButton(OrgWords.adminPlural("sms.addNumbersPrice", session, count,
            "price" to OrgPhones.money(session, quote, count)), primary = true, loading = state.buying,
            enabled = count > 0 && !state.reading && ready) { buy(quote) }
    } else if (offered || issue == "NUMBER_TYPE_PRICE_REQUIRED") {
        OrgButton(session.adminText("sms.refreshPrices"), loading = state.reading) { state.attempt++ }
    }
}
