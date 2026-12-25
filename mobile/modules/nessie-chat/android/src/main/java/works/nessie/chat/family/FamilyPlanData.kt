package works.nessie.chat

import java.text.DateFormat
import java.text.NumberFormat
import java.util.Currency
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow
import org.json.JSONObject

private const val FAMILY_BILLING = "/api/v1/billing-platform/billing"

/** The billing page's own words, kept under `billing.` in `Family.xcstrings`. */
internal fun PageSession.famBilling(key: String, vararg values: Pair<String, Any?>): String =
    fam("billing.$key", *values)

/** The languages the billing service writes in. */
internal fun PageSession.familyBillingLocale(): String {
    val language = copy.locale.language
    if (language != "en") return if (language in setOf("cs", "de", "es", "fr", "it")) language else "en-GB"
    return if (copy.locale.country == "US") "en-US" else "en-GB"
}

/** A refusal the billing service names is said in its own words; anything else is the page's one line. */
internal fun PageSession.familyBillingError(error: Exception): String {
    val code = familyBillingCode(error)
    val key = "billing.errors.$code"
    val known = fam(key)
    if (code.isNotEmpty() && known != key) return known
    return familyRefusalText(error, famBilling("statement.actionError"))
}

private fun familyBillingCode(error: Exception): String = (error as? PageFailure)?.detail?.text("code").orEmpty()

/** Options that were shown are no longer the ones on offer. */
internal fun familyBillingStale(error: Exception): Boolean = familyBillingCode(error) in
    setOf("BILLING_CONTEXT_REQUIRED", "BILLING_CONTEXT_STALE", "BILLING_CONTEXT_INVALID")

/** The plan on screen is out of date, so it is read again. */
internal fun familyBillingOutdated(error: Exception): Boolean =
    familyBillingStale(error) || (error as? PageFailure)?.code == "HTTP_403"

internal fun PageSession.familyBillingPath(path: String): String =
    FAMILY_BILLING + path + (if (path.contains("?")) "&" else "?") + "locale=" + familyBillingLocale()

/** The body a billing action sends back: the context the service wrote into the action, if any. */
internal fun familyBillingContext(action: JSONObject): JSONObject {
    val context = action.obj("request").obj("body").text("billing_context")
    return if (context.isEmpty()) JSONObject() else JSONObject().put("billing_context", context)
}

internal fun PageSession.familyBillingTime(text: String): String {
    val date = FamilyDay.instant(text) ?: return text
    return DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, copy.locale).format(date)
}

/** What the plan page read. [overview] is null for a parent who does not look after payments. */
internal data class FamilyPlan(val overview: JSONObject?, val addons: JSONObject?)

internal suspend fun PageSession.familyPlan(): FamilyPlan {
    if (!projObj("$FAMILY_BILLING/capability").optBoolean("canManageBilling")) return FamilyPlan(null, null)
    val overview = projObj(familyBillingPath("/overview"))
    val scope = overview.obj("financial_scope")
    val query = "billing_epoch=${segment(scope.text("epoch"))}&billing_mode=${segment(scope.text("mode"))}" +
        "&billing_organisation_id=${segment(scope.text("organisation_id"))}" +
        "&billing_revision=${scope.optInt("revision")}"
    // The add-ons are their own read: when it fails the rest of the plan still shows.
    return FamilyPlan(overview, familyOptional { projObj(familyBillingPath("/recurring-addons?$query")) })
}

/** UOA's credits as they read, or "about" them when they follow today's exchange rate. */
internal fun PageSession.familyCreditsFigure(amount: JSONObject, approximate: Boolean): String {
    if (!approximate) return amount.text("display")
    val value = abs(amount.text("credits").toDoubleOrNull() ?: 0.0)
    val step = if (value == 0.0) 1.0 else 10.0.pow(maxOf(0.0, floor(log10(value)) - 2))
    val about = Math.round(value / step) * step
    return famBilling("credits.about", "credits" to NumberFormat.getInstance(copy.locale).format(about))
}

internal fun PageSession.familyOfferTerms(offer: JSONObject): String = famBilling(
    "buy.offerTerms", "price" to offer.obj("payment_amount").text("display"),
    "credits" to familyCreditsFigure(offer.obj("credits_received"), offer.optJSONObject("credit_rate") != null),
)

/** "Today's rate: €1 ≈ 1,146 credits", or null while every offer is in dollars. */
internal fun PageSession.familyOfferRate(offers: List<JSONObject>, creditsPerUsd: String): String? {
    val rate = offers.firstNotNullOfOrNull { it.optJSONObject("credit_rate") } ?: return null
    val perUnit = rate.text("usd_per_unit").toDoubleOrNull() ?: return null
    val perUsd = creditsPerUsd.toDoubleOrNull() ?: return null
    val currency = runCatching { Currency.getInstance(rate.text("currency")) }.getOrNull() ?: return null
    val unit = NumberFormat.getCurrencyInstance(copy.locale).apply {
        this.currency = currency
        minimumFractionDigits = 0
        maximumFractionDigits = 0
    }.format(1)
    val credits = NumberFormat.getInstance(copy.locale).format(Math.round(perUnit * perUsd))
    return famBilling("buy.rate", "unit" to unit, "credits" to credits)
}

/** One automatic top-up option as one sentence; every figure is the billing service's. */
internal fun PageSession.familyReloadSentence(option: JSONObject): String {
    val threshold = option.optJSONObject("threshold_value")?.text("display")
        ?: option.obj("threshold").text("credits").let { credits ->
            credits.toBigDecimalOrNull()?.let { NumberFormat.getInstance(copy.locale).format(it) } ?: credits
        }
    return famBilling(
        "autoTopUp.option", "threshold" to threshold,
        "price" to option.obj("refill_payment_amount").text("display"),
        "credits" to familyCreditsFigure(
            option.obj("refill_credits_received"), option.optJSONObject("credit_rate") != null),
        "cap" to option.obj("monthly_cap").text("display"),
    )
}
