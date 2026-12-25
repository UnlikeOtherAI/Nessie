package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Subscriptions and add-ons: taking one opens the payment page, cancelling asks first. */
@Composable
internal fun FamilyPlanAddons(session: PageSession, data: JSONObject?, reload: () -> Unit) {
    val actions = rememberActions()
    val send = rememberFamilyBillingAction(session, actions, reload)
    var preview by remember { mutableStateOf<JSONObject?>(null) }
    if (data == null) {
        NessieSection(title = session.famBilling("addons.title")) {
            FamilyPlanFacts {
                FamilyRefusal(session.famBilling("addons.unavailable"))
                NessieButton(session.famBilling("addons.retry"), reload, variant = NessieButtonVariant.Secondary)
            }
        }
        return
    }
    val offers = data.rows("offers")
    if (offers.isEmpty()) return
    val manages = data.obj("viewer").text("role") == "billing_manager"
    val team = session.route.teams.firstOrNull { it.id == data.obj("subject").text("team_id") }?.directoryName

    fun run(offer: JSONObject, action: JSONObject) {
        if (action.id == "subscribe") {
            send("/recurring-addons/offers/${segment(offer.id)}/subscribe", familyBillingContext(action))
            return
        }
        val subscription = segment(action.obj("request").obj("body").text("subscription_id"))
        actions.submitRecovering("cancel", {
            if (familyBillingOutdated(it)) reload()
            session.familyBillingError(it)
        }) {
            preview = session.post(
                session.familyBillingPath("/recurring-addons/subscriptions/$subscription/cancellation/preview"),
                familyBillingContext(action),
            )
        }
    }

    NessieSection(
        title = if (team == null) session.famBilling("addons.title")
        else session.famBilling("addons.forTeam", "name" to team),
    ) {
        if (data.text("description").isNotEmpty()) FamilyPlanNote(data.text("description"))
        offers.forEach { offer ->
            key(offer.id) {
                FamilyPlanOffer(offer, manages, enabled = actions.busy == null) { run(offer, it) }
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
    }
    preview?.let { FamilyAddonCancellation(session, it, { preview = null }, reload) }
}

/** One add-on as one row: what it is and costs, where it stands, and what can be done about it. */
@Composable
private fun FamilyPlanOffer(
    offer: JSONObject, manages: Boolean, enabled: Boolean, run: (JSONObject) -> Unit,
) {
    val entitlement = offer.obj("entitlement")
    val subscribed = offer.optJSONObject("subscription") != null
    val offered = offer.rows("actions").filter {
        manages && (it.id != "subscribe" || !subscribed || it.optBoolean("enabled"))
    }
    Column {
        NessieListRow(
            offer.text("name"), subtitle = offer.text("description"),
            meta = offer.obj("monthly_price").text("display"),
        )
        FamilyPlanFacts {
            FamilyPlanLine(familyDetails(entitlement.text("display_status"), entitlement.text("description")).orEmpty())
            offer.strings("benefits").forEach { FamilyPlanLine("• $it") }
            offered.forEach { action ->
                NessieButton(
                    action.text("label"), { run(action) },
                    variant = if (action.id == "subscribe") NessieButtonVariant.Primary
                    else NessieButtonVariant.Secondary,
                    enabled = enabled && action.optBoolean("enabled"),
                )
            }
        }
    }
}

@Composable
private fun FamilyAddonCancellation(session: PageSession, preview: JSONObject, close: () -> Unit, reload: () -> Unit) {
    val actions = rememberActions()
    var confirmation by remember { mutableStateOf<JSONObject?>(null) }
    val done = confirmation
    fun dismiss() {
        if (actions.busy == null) close()
    }
    val confirming = actions.busy != null
    NessieSheet(
        title = done?.text("title") ?: preview.text("title"), isPresented = true, onClose = ::dismiss,
        size = NessieSheetSize.Large,
        confirm = if (done != null) null else NessieSheetAction(
            session.famBilling(if (confirming) "addons.confirming" else "addons.confirmCancellation"),
            enabled = !confirming, isLoading = confirming,
        ) {
            actions.submitRecovering("confirm", { session.familyBillingError(it) }) {
                confirmation = session.post(
                    session.familyBillingPath("/recurring-addons/cancellation/confirm"),
                    JSONObject().put("choice", "cancel_addon")
                        .put("idempotency_key", preview.text("idempotency_key"))
                        .put("preview_token", preview.text("preview_token")),
                )
                reload()
            }
        },
    ) {
        FamilyPlanNote((done ?: preview).text("description"))
        if (done == null) {
            val subscription = preview.obj("subscription")
            val ends = subscription.text("cancellation_effective_at")
            NessieSection {
                NessieListRow(session.famBilling("addons.offer"), subtitle = subscription.text("offer_name"))
                NessieListRow(session.famBilling("addons.status"), subtitle = subscription.text("display_status"))
                NessieListRow(
                    session.famBilling("addons.ends"),
                    subtitle = if (ends.isEmpty()) session.famBilling("addons.periodBoundary")
                    else session.familyBillingTime(ends),
                )
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
        NessiePageMargin {
            NessieButton(
                session.famBilling(if (done == null) "addons.keep" else "addons.close"), ::dismiss,
                variant = NessieButtonVariant.Secondary, enabled = !confirming,
            )
        }
    }
}
