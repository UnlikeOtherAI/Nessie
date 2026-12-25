package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The subscriptions and add-ons this organisation can have beside its plan. */
@Composable
internal fun OrgAddons(session: AdminSession, checkout: OrgCheckout, scope: JSONObject, reload: () -> Unit) {
    val action = rememberOrgAction()
    var preview by remember { mutableStateOf<JSONObject?>(null) }
    val path = OrgBillings.path(session, "/recurring-addons?billing_epoch=" + adminQuery(scope.text("epoch")) +
        "&billing_mode=" + adminQuery(scope.text("mode")) +
        "&billing_organisation_id=" + adminQuery(scope.text("organisation_id")) +
        "&billing_revision=" + scope.optLong("revision"))
    OrgLoaded(session, path, session.adminText("billing.addons.unavailable"), refusal = {
        // The bill moved on between the two reads: the new one names the new options.
        if (OrgBillings.isStale(it)) reload()
        null
    }) { answer, again ->
        val data = answer.obj("data")
        val offers = data.rows("offers")
        val manages = data.obj("viewer").text("role") == "billing_manager"
        val fail: (Exception) -> String = {
            if (OrgBillings.isStale(it)) reload()
            OrgBillings.message(session, it)
        }
        if (offers.isNotEmpty()) NessieSection(title = title(session, data), footer = data.text("description")) {
            for (offer in offers) key(offer.id) {
                Offer(offer)
                if (manages) for (offered in offer.rows("actions")) key(offered.id) {
                    val hidden = offered.id == "subscribe" && offer.optJSONObject("subscription") != null &&
                        !offered.optBoolean("enabled")
                    if (!hidden) OfferAction(offered, action.busy) {
                        action.run(offered.id, fail) {
                            if (offered.id == "subscribe") {
                                checkout.open(session.post(OrgBillings.path(session, "/recurring-addons/offers/" +
                                    segment(offer.id) + "/subscribe"), OrgBillings.context(offered)))
                            } else {
                                val id = offered.obj("request").obj("body").text("subscription_id")
                                preview = session.post(OrgBillings.path(session,
                                    "/recurring-addons/subscriptions/" + segment(id) + "/cancellation/preview"),
                                    OrgBillings.context(offered))
                            }
                        }
                    }
                }
            }
        }
        OrgProblem(session, action)
        preview?.let {
            AddonCancellation(session, it) { ended ->
                preview = null
                if (ended) {
                    again()
                    reload()
                }
            }
        }
    }
}

private fun title(session: AdminSession, data: JSONObject): String {
    val team = data.obj("subject").text("team_id")
    val found = session.viewer.raw.rows("uoaTeams").firstOrNull { team.isNotEmpty() && it.text("teamId") == team }
    return if (found == null) session.adminText("billing.addons.title")
        else session.adminText("billing.addons.forTeam", "name" to found.text("label"))
}

@Composable
private fun Offer(offer: JSONObject) {
    val held = offer.obj("entitlement")
    NessieListRow(offer.text("name"), subtitle = (listOf(offer.text("description"), held.text("display_status"),
        held.text("description")) + offer.orgStrings("benefits")).filter(String::isNotEmpty).joinToString("\n"),
        meta = offer.obj("monthly_price").text("display"), subtitleLines = 20)
}

@Composable
private fun OfferAction(offered: JSONObject, busy: Boolean, act: () -> Unit) {
    val enabled = offered.optBoolean("enabled")
    val cancels = offered.id == "cancel"
    NessieListRow(offered.text("label"),
        subtitle = offered.text("disabled_reason").takeIf { !enabled && it.isNotEmpty() },
        leading = NessieRowLeading.Icon(if (cancels) NessieIconName.MinusCircle else NessieIconName.Plus,
            if (cancels) NessieTone.Danger else NessieTone.Accent),
        destructive = cancels, subtitleLines = 4, onClick = act.takeIf { enabled && !busy })
}

/** Asks before an add-on ends. [close] says whether it was cancelled. */
@Composable
private fun AddonCancellation(session: AdminSession, preview: JSONObject, close: (Boolean) -> Unit) {
    val action = rememberOrgAction()
    var done by remember { mutableStateOf<JSONObject?>(null) }
    val ended = done
    NessieSheet(preview.text("title"), isPresented = true, onClose = { if (!action.busy) close(ended != null) },
        size = NessieSheetSize.Large) {
        if (ended != null) {
            NessiePageMargin {
                NessieNotice(ended.text("description"), title = ended.text("title"), tone = NessieTone.Success)
            }
            OrgButton(session.adminText("billing.addons.close"), primary = true) { close(true) }
        } else {
            val subscription = preview.obj("subscription")
            val ends = subscription.text("cancellation_effective_at")
            OrgNote(preview.text("description"), NessieTone.Warning)
            NessieSection {
                NessieValueRow(session.adminText("billing.addons.offer"), subscription.text("offer_name"))
                NessieValueRow(session.adminText("billing.addons.status"), subscription.text("display_status"))
                NessieValueRow(session.adminText("billing.addons.ends"),
                    if (ends.isEmpty()) session.adminText("billing.addons.periodBoundary")
                    else OrgFormat.moment(session, ends))
            }
            OrgProblem(session, action)
            OrgButton(session.adminText("billing.addons.keep"), enabled = !action.busy) { close(false) }
            OrgButton(if (action.busy) session.adminText("billing.addons.confirming")
                else session.adminText("billing.addons.confirmCancellation"), destructive = true,
                loading = action.busy) {
                action.run("confirm", { OrgBillings.message(session, it) }) {
                    done = session.post(OrgBillings.path(session, "/recurring-addons/cancellation/confirm"),
                        orgBody("choice" to "cancel_addon", "idempotency_key" to preview.text("idempotency_key"),
                            "preview_token" to preview.text("preview_token")))
                }
            }
        }
    }
}
