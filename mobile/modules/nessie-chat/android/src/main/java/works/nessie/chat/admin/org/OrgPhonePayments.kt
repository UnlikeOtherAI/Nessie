package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Paying for numbers, one payment each. A number is added by itself once its payment is confirmed.
 * [done] is called with the numbers added, when the person is done.
 */
@Composable
internal fun OrgPhonePayments(desk: OrgPhoneDesk, operations: List<String>, done: (List<String>) -> Unit) {
    val session = desk.session
    // Settled payments: the number each one added, or an empty text.
    var settled by remember { mutableStateOf(emptyMap<String, String>()) }
    var quote by remember { mutableStateOf<JSONObject?>(null) }
    val count = operations.size
    val price = quote
    val texts = desk.numbers.any { it.optBoolean("smsCapable") && it.obj("operation").id in operations }
    val summary = if (price == null) null else OrgWords.adminPlural("sms.payment.summary", session, count,
        "price" to OrgPhones.money(session, price)) +
        (if (texts) " " + session.adminText("sms.payment.textFunding") else "")
    NessieSection(title = OrgWords.adminPlural("sms.payment.title", session, count), footer = summary) {
        for (id in operations) key(id) {
            Payment(desk, id, { quote = it }, { settled = settled + (id to it) },
                open = if (count == 1) ({ number -> done(listOf(number)) }) else null)
        }
    }
    if (operations.all { it in settled }) {
        val added = operations.mapNotNull { settled[it] }.filter(String::isNotEmpty)
        OrgButton(if (added.isEmpty()) session.adminText("sms.chooseNumber") else session.adminText("sms.done"),
            primary = true) { done(added) }
    }
}

/** What billing and the provider say about one payment. */
private class PaymentState(val result: JSONObject) {
    val state = result.text("state")
    val payment = result.text("paymentState")
    val checkout = result.text("checkoutUrl")
    val quote: JSONObject? = result.optJSONObject("paymentQuote")
    val isUnstarted = state == "payment_not_started"
    val isAdded = state == "succeeded"
    val isEnded = state == "cancelled" || (state == "failed" && payment == "ended")
    val isStopping = state == "payment_cancellation_pending"
    val isWaiting = state == "awaiting_payment"
    val canPay = isWaiting && payment == "payment_required" && checkout.isNotEmpty()

    /** The payment page has not been made yet. */
    val isPreparing = isUnstarted || (isWaiting && payment == "payment_required" && !canPay)
    val isPaid = isWaiting && payment == "paid"
    val needsRecovery =
        result.id.isNotEmpty() && !isAdded && !isEnded && !isStopping && !isWaiting && !isUnstarted

    /** A line only when there is news. */
    fun news(session: AdminSession): String = when {
        isAdded || isEnded || canPay -> ""
        isStopping -> if (payment == "refund_required") session.adminText("sms.payment.states.refund_required")
            else session.adminText("sms.payment.states.ending")
        isPreparing -> session.adminText("sms.payment.preparing")
        needsRecovery -> if (state == "acquisition_billing_pending") {
            session.adminText("sms.payment.states.refund_required")
        } else session.adminText("sms.operationPending")
        else -> {
            val shown = payment.ifEmpty { "unavailable" }
            session.adminText("sms.payment.states.${shown}")
        }
    }
}

/** One payment's requests. Its state is read again by itself until it settles. */
private class PaymentRun(
    private val desk: OrgPhoneDesk, operationId: String, val action: OrgAction,
    private val changed: (PaymentState) -> Unit,
) {
    var shown by mutableStateOf<PaymentState?>(null)
        private set
    var unread by mutableStateOf(false)
        private set
    private val path = OrgPhones.BASE + "operations/" + segment(operationId)
    private var continued = false

    private suspend fun ask(step: String): PaymentState = PaymentState(desk.session.post("$path/$step"))

    private fun show(value: PaymentState) {
        shown = value
        changed(value)
    }

    private fun run(step: String, work: suspend () -> Unit) =
        action.run(step, { OrgBillings.message(desk.session, it) }, work = work)

    /** Every four seconds until the payment settles. One being stopped is asked to stop again instead. */
    suspend fun follow(open: ((String) -> Unit)?) {
        unread = false
        while (true) {
            if (!action.busy) {
                try {
                    val value = ask(if (shown?.isStopping == true) "cancel-payment" else "payment-status")
                    if (!action.busy) show(value)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    unread = true
                    return
                }
            }
            val now = shown
            if (now != null && (now.isAdded || now.isEnded)) {
                desk.read()
                return
            }
            if (now?.isPaid == true && !continued) {
                continued = true
                resume(open)
            }
            delay(4_000)
        }
    }

    fun pay() = run("pay") {
        val value = ask("payment-status")
        show(value)
        if (value.canPay) desk.session.openExternal(value.checkout)
    }

    /** Adds the number once billing confirms its payment. */
    fun resume(open: ((String) -> Unit)?) = run("continue") {
        val value = ask("continue")
        show(value)
        desk.read()
        val number = value.result.id
        if ((value.needsRecovery || value.isAdded) && number.isNotEmpty()) open?.invoke(number)
    }

    fun stop() = run("cancel") {
        show(ask("cancel-payment"))
        desk.read()
    }
}

/** [open] goes to the number once it exists, when it is the only one being paid for. */
@Composable
private fun Payment(
    desk: OrgPhoneDesk, operationId: String, quoted: (JSONObject) -> Unit, settled: (String) -> Unit,
    open: ((String) -> Unit)?,
) {
    val session = desk.session
    val action = rememberOrgAction(operationId)
    val latestQuoted by rememberUpdatedState(quoted)
    val latestSettled by rememberUpdatedState(settled)
    val run = remember(desk, operationId, action) {
        PaymentRun(desk, operationId, action) { value ->
            if (value.quote != null) latestQuoted(value.quote)
            if (value.isAdded || value.isEnded) latestSettled(if (value.isAdded) value.result.id else "")
        }
    }
    var attempt by remember { mutableIntStateOf(0) }
    var stopping by remember { mutableStateOf(false) }
    LaunchedEffect(run, attempt) { run.follow(open) }
    // Back from the payment page: what happened there is read at once.
    RefreshVisiblePage(session.page, busy = false) { attempt++ }
    val shown = run.shown
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
        if (shown != null) {
            val number = shown.result.text("phoneNumber").ifEmpty { session.adminText("sms.numberDetails") }
            val lines = listOf(shown.quote?.let {
                session.adminText("sms.payment.monthly", "price" to OrgPhones.money(session, it))
            }.orEmpty(), shown.news(session))
            NessieListRow(number, subtitle = lines.filter(String::isNotEmpty).joinToString("\n").ifEmpty { null },
                leading = if (shown.isAdded) NessieRowLeading.Icon(NessieIconName.CheckCircle, NessieTone.Success)
                    else NessieRowLeading.Icon(NessieIconName.Phone),
                accessory = when {
                    shown.isAdded -> NessieRowAccessory.Pill(session.adminText("sms.payment.added"), NessieTone.Success)
                    shown.isEnded -> NessieRowAccessory.Pill(session.adminText("sms.payment.notAdded"))
                    else -> null
                }, subtitleLines = 6)
            PaymentActions(session, run, shown, open) { stopping = true }
        } else if (run.unread) {
            NessieErrorState(session.adminText("sms.loadFailed"), layout = NessieStateLayout.Inline,
                onRetry = { attempt++ })
        } else NessieSpinner()
        OrgProblem(session, action)
    }
    NessieConfirm(stopping, session.adminText("sms.payment.cancelTitle"), session.adminText("sms.payment.cancel"),
        session.adminText("sms.back"), onConfirm = {
            stopping = false
            run.stop()
        }, onDismiss = { stopping = false }, message = session.adminText("sms.payment.cancelConfirm"))
}

@Composable
private fun PaymentActions(
    session: AdminSession, run: PaymentRun, shown: PaymentState, open: ((String) -> Unit)?, confirm: () -> Unit,
) {
    val action = run.action
    if (shown.canPay) {
        OrgButton(session.adminText("sms.payment.pay"), primary = true, loading = action.running == "pay",
            onClick = run::pay)
    }
    if (shown.isPaid || shown.isUnstarted) {
        OrgButton(if (shown.isPaid) session.adminText("sms.payment.continue")
            else session.adminText("sms.payment.next"), primary = true, loading = action.running == "continue") {
            run.resume(open)
        }
    }
    if (shown.needsRecovery && open != null) {
        OrgButton(session.adminText("sms.numberDetails")) { open(shown.result.id) }
    }
    if (shown.isWaiting || shown.isUnstarted || (shown.isStopping && action.failure != null)) {
        OrgButton(session.adminText("sms.payment.cancel"), loading = action.running == "cancel",
            enabled = !action.busy) {
            // Nothing can have been paid yet, so there is nothing to warn about.
            if (shown.isUnstarted || shown.payment == "payment_required") run.stop() else confirm()
        }
    }
}
