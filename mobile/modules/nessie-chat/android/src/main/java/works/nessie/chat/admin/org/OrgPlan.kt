package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

private const val SEATS_MAX = 1_000_000

/** The organisation's plan, and what the server offers to do with it. */
@Composable
internal fun OrgPlan(session: AdminSession, checkout: OrgCheckout, offer: JSONObject, reload: () -> Unit) {
    val action = rememberOrgAction()
    val monthly = offer.obj("plan").obj("monthly_subscription")
    val terms = "monthly" to monthly.text("display")
    val actions = offer.rows("actions")
    val fixedSeats = monthly.text("charge_basis") == "per_seat" && monthly.text("seat_policy") == "fixed"
    var seats by remember { mutableStateOf("") }
    var refused by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<JSONObject?>(null) }
    NessieSection(title = session.adminText("billing.statement.yourPlan")) {
        NessieListRow(offer.obj("plan").text("display_name"),
            subtitle = if (monthly.text("amount_role") == "per_seat_unit")
                session.adminText("billing.statement.planTermsPerSeat", terms)
            else session.adminText("billing.statement.planTerms", terms),
            meta = offer.obj("subscription").text("display_status")
                .ifEmpty { session.adminText("billing.statement.notSubscribed") },
            leading = NessieRowLeading.Icon(NessieIconName.Pricing), subtitleLines = 4)
    }
    if (fixedSeats && actions.any { it.id == "upgrade" }) OrgField(
        session.adminText("billing.statement.fixedSeatsLabel"), seats, {
            seats = it.filter(Char::isDigit)
            refused = false
        }, required = true,
        error = if (refused) session.adminText("billing.statement.fixedSeatsError") else null,
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Number))
    fun act(chosen: JSONObject) {
        val count = seats.toIntOrNull()?.takeIf { it in 1..SEATS_MAX }
        refused = chosen.id == "upgrade" && fixedSeats && count == null
        if (refused) return
        action.run(chosen.id, {
            if (OrgBillings.isStale(it)) reload()
            OrgBillings.message(session, it)
        }) {
            val body = OrgBillings.context(chosen)
            if (chosen.id == "cancel") {
                preview = session.post(OrgBillings.path(session, "/cancellation/preview"), body)
            } else {
                if (chosen.id == "upgrade" && fixedSeats) body.put("fixed_seat_quantity", count)
                checkout.open(session.post(OrgBillings.path(session, "/actions/" + segment(chosen.id)), body))
            }
        }
    }
    for (offered in actions) key(offered.id) {
        val enabled = offered.optBoolean("enabled")
        OrgButton(offered.text("label"), primary = offered.id == "upgrade", destructive = offered.id == "cancel",
            loading = action.running == offered.id, enabled = enabled && !action.busy) { act(offered) }
        val reason = offered.text("disabled_reason")
        if (!enabled && reason.isNotEmpty()) OrgNote(reason)
    }
    OrgProblem(session, action)
    preview?.let { PlanCancellation(session, it, reload) { preview = null } }
}

/** What cancelling ends, and the choice where there is one. */
@Composable
private fun PlanCancellation(session: AdminSession, preview: JSONObject, reload: () -> Unit, close: () -> Unit) {
    val action = rememberOrgAction()
    val confirm = preview.obj("confirm_action")
    var selection by remember { mutableStateOf(confirm.text("default_selection")) }
    var done by remember { mutableStateOf<JSONObject?>(null) }
    val ended = done
    val finish = {
        close()
        reload()
    }
    NessieSheet(preview.text("title"), isPresented = true, onClose = {
        if (!action.busy) { if (ended == null) close() else finish() }
    }, size = NessieSheetSize.Large) {
        if (ended != null) {
            NessiePageMargin {
                NessieNotice(ended.text("message"), title = ended.text("title"), tone = NessieTone.Success)
            }
            Services(ended.rows("cancelled_services"), null) {
                it.text("effective_at").ifEmpty { null }?.let { day ->
                    session.adminText("billing.cancellation.effective", "date" to OrgFormat.day(session, day))
                }
            }
            Indirect(session, ended)
            OrgButton(session.adminText("billing.cancellation.close"), primary = true, onClick = finish)
        } else {
            OrgNote(preview.text("message"), NessieTone.Warning)
            Choices(session, preview.rows("choices"), selection, !action.busy) { selection = it }
            Services(preview.rows("direct_services"),
                session.adminText("billing.cancellation.directSubscriptions")) {
                OrgWords.adminPlural("billing.cancellation.directUsers", session, it.optInt("direct_user_count"))
            }
            Indirect(session, preview)
            OrgProblem(session, action)
            OrgButton(session.adminText("billing.cancellation.keepSubscription"), enabled = !action.busy,
                onClick = close)
            OrgButton(if (action.busy) session.adminText("billing.cancellation.confirming")
                else confirm.text("label"), destructive = true, loading = action.busy,
                enabled = !confirm.optBoolean("selection_required") || selection.isNotEmpty()) {
                action.run("confirm", { OrgBillings.message(session, it) }) {
                    done = session.post(OrgBillings.path(session, "/cancellation/confirm"), orgBody(
                        "preview_token" to preview.text("preview_token"),
                        "idempotency_key" to confirm.text("idempotency_key"),
                        "selection" to selection.ifEmpty { null }))
                }
            }
        }
    }
}

@Composable
private fun Choices(
    session: AdminSession, choices: List<JSONObject>, selection: String, enabled: Boolean, choose: (String) -> Unit,
) {
    if (choices.isEmpty()) return
    NessieSection(title = session.adminText("billing.cancellation.chooseWhatToCancel")) {
        for (choice in choices) key(choice.id) {
            NessieChoiceRow(choice.text("label"), choice.id == selection, { choose(choice.id) },
                detail = choice.text("description"), enabled = enabled)
        }
    }
}

@Composable
private fun Indirect(session: AdminSession, answer: JSONObject) =
    Services(answer.rows("indirect_services"), session.adminText("billing.cancellation.indirectServices")) {
        it.text("impact")
    }

@Composable
private fun Services(services: List<JSONObject>, title: String?, detail: (JSONObject) -> String?) {
    if (services.isEmpty()) return
    NessieSection(title = title) {
        services.forEachIndexed { index, service ->
            key(index) { NessieListRow(service.text("display_name"), subtitle = detail(service), subtitleLines = 6) }
        }
    }
}
