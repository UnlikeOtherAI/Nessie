package works.nessie.chat

import androidx.compose.runtime.*
import java.text.NumberFormat
import java.util.Currency
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToLong
import org.json.JSONObject
import works.nessie.ui.*

private enum class Buying { Credits, Automatic }

/** Buying credits, once or whenever they run low. */
@Composable
internal fun OrgFunding(session: AdminSession, checkout: OrgCheckout, funding: JSONObject, reload: () -> Unit) {
    // The terms an open choice was made from do not change under it.
    var open by remember { mutableStateOf<Pair<Buying, JSONObject>?>(null) }
    val may = funding.obj("capabilities")
    val automatic = funding.obj("automatic_top_up")
    OrgButton(session.adminText("billing.credits.buyCredits"), primary = true,
        enabled = may.optBoolean("can_top_up")) { open = Buying.Credits to funding }
    if (!may.optBoolean("can_top_up")) OrgNote(funding.obj("funding_policy").text("description"))
    NessieSection {
        val manages = may.optBoolean("can_manage_automatic_top_up")
        NessieListRow(session.adminText("billing.credits.autoTopUp"), subtitle = automatic.text("description"),
            meta = automatic.text("display_status"), leading = NessieRowLeading.Icon(NessieIconName.Refresh),
            accessory = if (manages) NessieRowAccessory.Chevron else null, subtitleLines = 4,
            onClick = if (manages) ({ open = Buying.Automatic to funding }) else null)
    }
    val (kind, terms) = open ?: return
    val close = { open = null }
    val review = {
        open = null
        reload()
    }
    when (kind) {
        Buying.Credits -> BuySheet(session, checkout, terms, close, review)
        Buying.Automatic -> AutomaticSheet(session, checkout, terms, close, review)
    }
}

@Composable
private fun BuySheet(
    session: AdminSession, checkout: OrgCheckout, funding: JSONObject, close: () -> Unit, review: () -> Unit,
) {
    val action = rememberOrgAction()
    val policy = funding.obj("funding_policy")
    val offers = policy.rows("offers")
    val ready = offers.filter { it.optBoolean("available") }
    var chosen by remember {
        mutableStateOf((ready.firstOrNull { it.obj("action").optBoolean("enabled") } ?: ready.firstOrNull())
            ?.id.orEmpty())
    }
    val selected = ready.firstOrNull { it.id == chosen }
    val button = selected?.obj("action")
    val stale = OrgBillings.isStale(action.failure)
    NessieSheet(policy.text("title"), isPresented = true, onClose = { if (!action.busy) close() },
        size = NessieSheetSize.Large) {
        OrgNote(policy.text("description"))
        NessieSection(footer = offerRate(session, offers, funding.obj("conversion").text("credits_per_usd"))) {
            for (offer in offers) key(offer.id) {
                NessieChoiceRow(offerTerms(session, offer), offer.id == selected?.id, { chosen = offer.id },
                    detail = offerDetail(session, offer),
                    enabled = offer.optBoolean("available") && !action.busy && !stale)
            }
        }
        val reason = button?.text("disabled_reason").orEmpty()
        if (button != null && !button.optBoolean("enabled") && reason.isNotEmpty()) {
            OrgNote(session.adminText("billing.buy.unavailableReason", "reason" to reason))
        }
        OrgProblem(session, action)
        if (stale) OrgButton(session.adminText("billing.credits.reviewUpdatedOptions"), primary = true,
            onClick = review)
        else OrgButton(when {
            action.busy -> session.adminText("billing.buy.redirecting")
            button != null -> button.text("label")
            else -> session.adminText("billing.buy.noAvailableOffers")
        }, primary = true, loading = action.busy, enabled = button?.optBoolean("enabled") == true) {
            if (button != null) action.run("buy", { OrgBillings.message(session, it) }) {
                checkout.open(session.post(OrgBillings.path(session, "/credits/top-ups/" + segment(chosen)),
                    OrgBillings.context(button)))
                close()
            }
        }
    }
}

private fun offerDetail(session: AdminSession, offer: JSONObject): String {
    val reason = if (offer.optBoolean("available")) "" else session.adminText("billing.buy.unavailableReason",
        "reason" to offer.text("unavailable_reason").ifEmpty { session.adminText("billing.buy.unavailable") })
    return listOf(offer.text("description"), reason).filter(String::isNotEmpty).joinToString(" ")
}

/** A price and what it buys: exact for dollars, about that for an amount that follows today's rate. */
private fun offerTerms(session: AdminSession, offer: JSONObject): String = session.adminText("billing.buy.offerTerms",
    "price" to offer.obj("payment_amount").text("display"),
    "credits" to credits(session, offer.obj("credits_received"), offer.optJSONObject("credit_rate") != null))

private fun credits(session: AdminSession, amount: JSONObject, approximate: Boolean): String =
    if (approximate) session.adminText("billing.credits.about",
        "credits" to OrgFormat.number(session, about(amount.text("credits")))) else amount.text("display")

/** Credits to three significant figures, for a figure that is only "about" what it says. */
private fun about(raw: String): Double {
    val value = abs(raw.toDoubleOrNull() ?: 0.0)
    if (value == 0.0) return 0.0
    val step = 10.0.pow(max(0.0, floor(log10(value)) - 2))
    return (value / step).roundToLong() * step
}

/** Today's rate for offers in the region's currency; null while every offer is in dollars. */
private fun offerRate(session: AdminSession, offers: List<JSONObject>, creditsPerUsd: String): String? {
    val rate = offers.firstNotNullOfOrNull { it.optJSONObject("credit_rate") } ?: return null
    val unit = NumberFormat.getCurrencyInstance(session.page.copy.locale).apply {
        runCatching { currency = Currency.getInstance(rate.text("currency")) }
        minimumFractionDigits = 0
        maximumFractionDigits = 0
    }.format(1L)
    val worth = (rate.text("usd_per_unit").toDoubleOrNull() ?: return null) *
        (creditsPerUsd.toDoubleOrNull() ?: return null)
    return session.adminText("billing.buy.rate", "unit" to unit, "credits" to OrgFormat.number(session, worth))
}

@Composable
private fun AutomaticSheet(
    session: AdminSession, checkout: OrgCheckout, funding: JSONObject, close: () -> Unit, review: () -> Unit,
) {
    val action = rememberOrgAction()
    val automatic = funding.obj("automatic_top_up")
    val options = automatic.rows("options")
    val on = automatic.text("state") != "disabled"
    fun id(option: JSONObject) = option.obj("setup_action").obj("request").obj("body").text("option_id")
    var chosen by remember {
        mutableStateOf((options.firstOrNull { it.optBoolean("selected") } ?: options.firstOrNull())
            ?.let(::id).orEmpty())
    }
    val selected = options.firstOrNull { id(it) == chosen }
    val updates = on && selected?.obj("update_action")?.optBoolean("enabled") == true
    val button = selected?.obj(if (updates) "update_action" else "setup_action")
    val stale = OrgBillings.isStale(action.failure)
    val blocked = action.busy || stale
    /** Sends an action the server offered. A [hosted] one answers with a page to open. */
    fun send(offered: JSONObject, tail: String, hosted: Boolean) =
        action.run(tail, { OrgBillings.message(session, it) }) {
            val answer = session.post(OrgBillings.path(session, "/credits/auto-top-up$tail"),
                OrgBillings.context(offered))
            if (hosted) {
                checkout.open(answer)
                close()
            } else review()
        }
    NessieSheet(session.adminText("billing.autoTopUp.title"), isPresented = true,
        onClose = { if (!action.busy) close() }, size = NessieSheetSize.Large) {
        OrgNote(automatic.text("description"))
        NessieSection(footer = if (on) session.adminText("billing.autoTopUp.chargedThisMonth",
            "amount" to automatic.obj("charged_this_month").text("display")) else null) {
            for (option in options) key(id(option)) {
                NessieChoiceRow(reloadSentence(session, option), id(option) == chosen, { chosen = id(option) },
                    enabled = !blocked)
            }
        }
        val reason = button?.text("disabled_reason").orEmpty()
        if (button != null && !button.optBoolean("enabled") && reason.isNotEmpty()) OrgNote(reason)
        OrgProblem(session, action)
        if (stale) OrgButton(session.adminText("billing.credits.reviewUpdatedOptions"), primary = true,
            onClick = review)
        if (button != null) OrgButton(button.text("label"), primary = !stale, loading = action.busy,
            enabled = button.optBoolean("enabled") && !blocked) {
            send(button, "/options/" + segment(chosen) + if (updates) "/select" else "/setup", hosted = !updates)
        }
        val recover = automatic.obj("recover_action")
        if (recover.optBoolean("enabled")) OrgButton(recover.text("label"), enabled = !blocked) {
            send(recover, "/recover", hosted = true)
        }
        val disable = automatic.obj("disable_action")
        if (disable.optBoolean("enabled")) OrgButton(disable.text("label"), destructive = true, enabled = !blocked) {
            send(disable, "/disable", hosted = false)
        }
    }
}

/** When it buys, what it charges, what that buys, and the most it charges in a month. */
private fun reloadSentence(session: AdminSession, option: JSONObject): String =
    session.adminText("billing.autoTopUp.option",
        "threshold" to option.obj("threshold_value").text("display")
            .ifEmpty { OrgFormat.decimal(session, option.obj("threshold").text("credits")) },
        "price" to option.obj("refill_payment_amount").text("display"),
        "credits" to credits(session, option.obj("refill_credits_received"),
            option.optJSONObject("credit_rate") != null),
        "cap" to option.obj("monthly_cap").text("display"))
