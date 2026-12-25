package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** A finite return check tolerates delayed webhooks; coming back never proves a payment. */
private val checkDelays = listOf(0L, 1_500L, 3_000L, 6_000L, 12_000L)

private enum class CheckoutPhase { Checking, Refreshed, Failed, Pending, Resolved, DetailsFailed }

/** The payment page open in the browser, and the purchase it is for. */
internal class OrgCheckout(
    private val session: AdminSession, private val purchase: MutableState<String>,
    private val opened: MutableState<Boolean>, private val checks: MutableIntState,
) {
    val purchaseId: String get() = purchase.value
    /** How many times the payment was looked at; nothing is shown before the first. */
    val attempt: Int get() = checks.intValue

    /** Follows a hosted action's answer to the payment page. */
    fun open(answer: JSONObject) {
        purchase.value = answer.text("purchase_id")
        opened.value = true
        session.openExternal(answer.text("redirect_url"))
    }

    fun check() { checks.intValue++ }

    /** The app is in front again. */
    fun returned() {
        if (!opened.value) return
        opened.value = false
        check()
    }
}

@Composable
internal fun rememberOrgCheckout(session: AdminSession): OrgCheckout {
    val linked = session.query["uoa_billing"] in listOf("checkout_complete", "checkout_cancelled")
    val purchase = rememberSaveable { mutableStateOf("") }
    val opened = rememberSaveable { mutableStateOf(false) }
    val checks = rememberSaveable { mutableIntStateOf(if (linked) 1 else 0) }
    return remember(session) { OrgCheckout(session, purchase, opened, checks) }
}

/** What became of a payment, once the person is back from it. */
@Composable
internal fun OrgCheckoutPanel(session: AdminSession, checkout: OrgCheckout, settled: () -> Unit) {
    var phase by remember { mutableStateOf(CheckoutPhase.Checking) }
    var purchase by remember { mutableStateOf<JSONObject?>(null) }
    RefreshVisiblePage(session.page, busy = false, refresh = checkout::returned)
    LaunchedEffect(checkout.attempt) {
        if (checkout.attempt == 0) return@LaunchedEffect
        phase = CheckoutPhase.Checking
        phase = try {
            check(session, checkout.purchaseId) { purchase = it }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            CheckoutPhase.Failed
        }
        if (phase != CheckoutPhase.Failed) settled()
    }
    if (checkout.attempt == 0) return
    Panel(session, checkout, phase, purchase)
}

private suspend fun check(session: AdminSession, purchaseId: String, show: (JSONObject) -> Unit): CheckoutPhase {
    for (pause in checkDelays) {
        delay(pause)
        if (purchaseId.isEmpty()) {
            if (!confirmed(session)) return CheckoutPhase.Failed
            continue
        }
        val status = session.get(OrgBillings.path(session,
            "/credits/purchase-status?purchase_id=" + adminQuery(purchaseId)))
        show(status)
        if (!status.optBoolean("awaiting_confirmation")) return try {
            if (confirmed(session)) CheckoutPhase.Resolved else CheckoutPhase.DetailsFailed
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            CheckoutPhase.DetailsFailed
        }
    }
    return if (purchaseId.isEmpty()) CheckoutPhase.Refreshed else CheckoutPhase.Pending
}

/** Whether UnlikeOtherAI confirms the balance again. */
private suspend fun confirmed(session: AdminSession): Boolean =
    session.get(OrgBillings.path(session, "/overview")).obj("sections").obj("credits").text("state") == "confirmed"

@Composable
private fun Panel(session: AdminSession, checkout: OrgCheckout, phase: CheckoutPhase, purchase: JSONObject?) {
    val state = purchase?.text("state").orEmpty()
    val failed = phase == CheckoutPhase.Failed
    val partial = phase == CheckoutPhase.DetailsFailed
    val plain = when (phase) {
        CheckoutPhase.Failed -> session.adminText("billing.checkout.refreshFailed")
        CheckoutPhase.Refreshed -> session.adminText("billing.checkout.refreshed")
        else -> session.adminText("billing.checkout.refreshing")
    }
    val extra = when {
        purchase == null -> null
        partial -> session.adminText("billing.checkout.detailsRefreshFailed")
        failed -> plain
        else -> null
    }
    val tone = when {
        failed || partial || state in listOf("requires_action", "failed", "expired", "needs_review") ->
            NessieTone.Warning
        state == "succeeded" -> NessieTone.Success
        else -> NessieTone.Info
    }
    val continuation = purchase?.optJSONObject("continuation")?.takeIf {
        state in listOf("open", "requires_action", "failed") && it.text("purchase_id").isNotEmpty() &&
            it.text("purchase_id") == checkout.purchaseId
    }
    NessiePageMargin {
        NessieNotice(listOfNotNull(purchase?.text("message") ?: plain, extra).joinToString("\n"),
            title = purchase?.text("title") ?: session.adminText("billing.checkout.title"), tone = tone) {
            if (continuation != null) NessieButton(session.adminText("billing.checkout.continuePayment"),
                { checkout.open(continuation) }, variant = NessieButtonVariant.Primary,
                size = NessieButtonSize.Compact)
            NessieButton(session.adminText("billing.checkout.refresh"), checkout::check,
                size = NessieButtonSize.Compact, enabled = phase != CheckoutPhase.Checking)
        }
    }
}
