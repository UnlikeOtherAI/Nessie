package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import java.text.DateFormat
import org.json.JSONObject
import works.nessie.ui.*

private const val FAMILY_MOST_SEATS = 1_000_000

/** The plan and the actions the billing service offers for it. */
@Composable
internal fun FamilyPlanSubscription(session: PageSession, plan: JSONObject, reload: () -> Unit) {
    val actions = rememberActions()
    val send = rememberFamilyBillingAction(session, actions, reload)
    var seats by remember { mutableStateOf("") }
    var seatsWrong by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<JSONObject?>(null) }
    val monthly = plan.obj("plan").obj("monthly_subscription")
    val offered = plan.rows("actions")
    val fixedSeats = monthly.text("charge_basis") == "per_seat" && monthly.text("seat_policy") == "fixed"

    fun run(action: JSONObject) {
        if (action.id == "cancel") {
            actions.submitRecovering("cancel", {
                if (familyBillingOutdated(it)) reload()
                session.familyBillingError(it)
            }) {
                preview = session.post(
                    session.familyBillingPath("/cancellation/preview"), familyBillingContext(action))
            }
            return
        }
        val body = familyBillingContext(action)
        if (action.id == "upgrade" && fixedSeats) {
            val count = seats.trim().toIntOrNull()
            seatsWrong = count == null || count < 1 || count > FAMILY_MOST_SEATS
            if (count == null || seatsWrong) return
            body.put("fixed_seat_quantity", count)
        }
        send("/actions/${segment(action.id)}", body)
    }

    NessieSection(title = session.famBilling("statement.yourPlan")) {
        val terms = if (monthly.text("amount_role") == "per_seat_unit") "planTermsPerSeat" else "planTerms"
        Column {
            NessieListRow(
                plan.obj("plan").text("display_name"),
                subtitle = familyDetails(
                    session.famBilling("statement.$terms", "monthly" to monthly.text("display")),
                    plan.optJSONObject("subscription")?.text("display_status")
                        ?: session.famBilling("statement.notSubscribed"),
                ),
            )
            FamilyPlanFacts {
                if (fixedSeats && offered.any { it.id == "upgrade" }) {
                    FamilyPlanLine(session.famBilling("statement.fixedSeatsLabel"))
                    NessieTextField(
                        seats, { seats = it.filter(Char::isDigit); seatsWrong = false },
                        placeholder = session.famBilling("statement.fixedSeatsLabel"), hasError = seatsWrong,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    )
                    if (seatsWrong) FamilyRefusal(session.famBilling("statement.fixedSeatsError"))
                }
                offered.forEach { action ->
                    key(action.id) {
                        NessieButton(
                            action.text("label"), { run(action) },
                            variant = if (action.id == "upgrade") NessieButtonVariant.Primary
                            else NessieButtonVariant.Secondary,
                            enabled = action.optBoolean("enabled") && actions.busy == null,
                        )
                        if (!action.optBoolean("enabled")) FamilyPlanLine(action.text("disabled_reason"))
                    }
                }
                actions.error?.let { FamilyRefusal(it) }
            }
        }
    }
    preview?.let { FamilyPlanCancellation(session, it, { preview = null }, reload) }
}

@Composable
private fun FamilyPlanCancellation(session: PageSession, preview: JSONObject, close: () -> Unit, reload: () -> Unit) {
    val actions = rememberActions()
    val asked = preview.obj("confirm_action")
    var choice by remember { mutableStateOf(asked.text("default_selection")) }
    var confirmation by remember { mutableStateOf<JSONObject?>(null) }
    val done = confirmation
    fun dismiss() {
        if (actions.busy == null) close()
    }
    NessieSheet(
        title = done?.text("title") ?: preview.text("title"), isPresented = true, onClose = ::dismiss,
        size = NessieSheetSize.Large,
        confirm = if (done != null) null else NessieSheetAction(
            asked.text("label"),
            enabled = actions.busy == null && (!asked.optBoolean("selection_required") || choice.isNotEmpty()),
            isLoading = actions.busy != null,
        ) {
            actions.submitRecovering("confirm", { session.familyBillingError(it) }) {
                confirmation = session.post(
                    session.familyBillingPath("/cancellation/confirm"),
                    JSONObject().put("preview_token", preview.text("preview_token"))
                        .put("idempotency_key", asked.text("idempotency_key"))
                        .put("selection", choice.ifEmpty { JSONObject.NULL }),
                )
                reload()
            }
        },
    ) {
        FamilyPlanNote((done ?: preview).text("message"))
        if (done == null) {
            FamilyPlanChoices(session, preview, choice) { choice = it }
        } else {
            NessieSection {
                done.rows("cancelled_services").forEach { service ->
                    val day = FamilyDay.instant(service.text("effective_at"))?.let {
                        DateFormat.getDateInstance(DateFormat.MEDIUM, session.copy.locale).format(it)
                    }
                    NessieListRow(
                        service.text("display_name"),
                        subtitle = day?.let { session.famBilling("cancellation.effective", "date" to it) },
                    )
                }
            }
        }
        FamilyPlanIndirect(session, (done ?: preview).rows("indirect_services"))
        actions.error?.let { FamilyRefusalLine(it) }
        NessiePageMargin {
            NessieButton(
                session.famBilling(if (done == null) "cancellation.keepSubscription" else "cancellation.close"),
                ::dismiss, variant = NessieButtonVariant.Secondary, enabled = actions.busy == null,
            )
        }
    }
}

@Composable
private fun FamilyPlanChoices(session: PageSession, preview: JSONObject, choice: String, choose: (String) -> Unit) {
    val choices = preview.rows("choices")
    if (choices.isNotEmpty()) {
        NessieSection(title = session.famBilling("cancellation.chooseWhatToCancel")) {
            choices.forEach { option ->
                key(option.id) {
                    NessieChoiceRow(
                        option.text("label"), isSelected = choice == option.id, onClick = { choose(option.id) },
                        detail = option.text("description"), kind = NessieChoiceKind.Single,
                    )
                }
            }
        }
    }
    val direct = preview.rows("direct_services")
    if (direct.isNotEmpty()) {
        NessieSection(title = session.famBilling("cancellation.directSubscriptions")) {
            direct.forEach { service ->
                NessieListRow(
                    service.text("display_name"),
                    subtitle = session.famCount(
                        "billing.cancellation.directUsers", service.optInt("direct_user_count")),
                )
            }
        }
    }
}

@Composable
private fun FamilyPlanIndirect(session: PageSession, services: List<JSONObject>) {
    if (services.isEmpty()) return
    NessieSection(title = session.famBilling("cancellation.indirectServices")) {
        services.forEach { NessieListRow(it.text("display_name"), subtitle = it.text("impact")) }
    }
}
