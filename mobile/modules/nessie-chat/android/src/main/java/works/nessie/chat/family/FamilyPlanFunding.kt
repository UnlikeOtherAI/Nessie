package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

/** Sends one billing action. A hosted one answers with a page to pay on, opened in the browser. */
@Composable
internal fun rememberFamilyBillingAction(
    session: PageSession, actions: PageActions, reload: () -> Unit,
    stale: () -> Unit = {}, done: () -> Unit = reload,
): (String, JSONObject) -> Unit {
    val links = LocalUriHandler.current
    return { path, body ->
        actions.submitRecovering(path, { error ->
            if (familyBillingStale(error)) stale()
            if (familyBillingOutdated(error)) reload()
            if (error is PageFailure) session.familyBillingError(error)
            else session.famBilling("checkout.openFailed")
        }) {
            val answer = session.post(session.familyBillingPath(path), body)
            val page = answer.text("redirect_url")
            if (page.isNotEmpty() && session.active()) links.openUri(page)
            done()
        }
    }
}

/** Buying credits and automatic top-up. Both lead to the billing service's own payment page. */
@Composable
internal fun FamilyPlanFunding(session: PageSession, funding: JSONObject, reload: () -> Unit) {
    var buying by remember { mutableStateOf<JSONObject?>(null) }
    var automating by remember { mutableStateOf<JSONObject?>(null) }
    val capabilities = funding.obj("capabilities")
    val automatic = funding.obj("automatic_top_up")
    NessieSection(title = session.famBilling("credits.buyCredits")) {
        FamilyPlanFacts {
            NessieButtonRow {
                NessieButton(
                    session.famBilling("credits.buyCredits"), { buying = funding },
                    variant = NessieButtonVariant.Primary, enabled = capabilities.optBoolean("can_top_up"),
                )
                NessieButton(
                    session.famBilling("credits.autoTopUp"), { automating = funding },
                    variant = NessieButtonVariant.Secondary,
                    enabled = capabilities.optBoolean("can_manage_automatic_top_up"),
                )
            }
            FamilyPlanLine(familyDetails(automatic.text("display_status"), automatic.text("description")).orEmpty())
            if (!capabilities.optBoolean("can_top_up")) {
                FamilyPlanLine(funding.obj("funding_policy").text("description"))
            }
        }
    }
    // Each sheet keeps the options it opened with: a refresh behind it cannot change what is chosen.
    buying?.let { shown -> FamilyBuyCredits(session, shown, { buying = null }, reload) }
    automating?.let { shown -> FamilyAutoTopUp(session, shown, { automating = null }, reload) }
}

@Composable
private fun FamilyBuyCredits(session: PageSession, funding: JSONObject, close: () -> Unit, reload: () -> Unit) {
    val actions = rememberActions()
    var stale by remember { mutableStateOf(false) }
    val send = rememberFamilyBillingAction(session, actions, reload, { stale = true }) {
        close()
        reload()
    }
    val policy = funding.obj("funding_policy")
    val offers = policy.rows("offers")
    var chosen by remember { mutableStateOf("") }
    val available = offers.filter { it.optBoolean("available") }
    val selected = available.firstOrNull { it.id == chosen }
        ?: available.firstOrNull { it.obj("action").optBoolean("enabled") } ?: available.firstOrNull()
    val action = selected?.obj("action")
    NessieSheet(
        title = policy.text("title"), isPresented = true, onClose = { if (actions.busy == null) close() },
        size = NessieSheetSize.Large,
    ) {
        FamilyPlanNote(policy.text("description"))
        NessieSection {
            offers.forEach { offer ->
                key(offer.id) {
                    val unavailable = if (offer.optBoolean("available")) null else session.famBilling(
                        "buy.unavailableReason",
                        "reason" to offer.text("unavailable_reason").ifEmpty { session.famBilling("buy.unavailable") },
                    )
                    NessieChoiceRow(
                        session.familyOfferTerms(offer), isSelected = selected?.id == offer.id,
                        onClick = { chosen = offer.id },
                        detail = offer.text("description"),
                        kind = NessieChoiceKind.Single,
                        lockedReason = unavailable,
                    )
                }
            }
        }
        session.familyOfferRate(offers, funding.obj("conversion").text("credits_per_usd"))?.let { FamilyPlanNote(it) }
        if (action != null && !action.optBoolean("enabled") && action.text("disabled_reason").isNotEmpty()) {
            FamilyPlanNote(
                session.famBilling("buy.unavailableReason", "reason" to action.text("disabled_reason")))
        }
        actions.error?.let { FamilyRefusalLine(it) }
        val label = when {
            actions.busy != null -> session.famBilling("buy.redirecting")
            action != null -> action.text("label")
            else -> session.famBilling("buy.noAvailableOffers")
        }
        NessiePageMargin {
            NessieButton(label, {
                if (selected != null && action != null) {
                    send("/credits/top-ups/${segment(selected.id)}", familyBillingContext(action))
                }
            }, variant = NessieButtonVariant.Primary,
                enabled = action?.optBoolean("enabled") == true && actions.busy == null && !stale)
        }
        if (stale) FamilyReviewOptions(session, close)
    }
}

/** After a refusal for stale options: back to the plan, which has been read again. */
@Composable
private fun FamilyReviewOptions(session: PageSession, close: () -> Unit) {
    NessiePageMargin {
        NessieButton(
            session.famBilling("credits.reviewUpdatedOptions"), close, variant = NessieButtonVariant.Secondary)
    }
}

@Composable
private fun FamilyAutoTopUp(session: PageSession, funding: JSONObject, close: () -> Unit, reload: () -> Unit) {
    val actions = rememberActions()
    var stale by remember { mutableStateOf(false) }
    val send = rememberFamilyBillingAction(session, actions, reload, { stale = true }) {
        close()
        reload()
    }
    val automatic = funding.obj("automatic_top_up")
    val options = automatic.rows("options")
    fun id(option: JSONObject) = option.obj("setup_action").obj("request").obj("body").text("option_id")
    var chosen by remember { mutableStateOf("") }
    val selected = options.firstOrNull { id(it) == chosen }
        ?: options.firstOrNull { it.optBoolean("selected") } ?: options.firstOrNull()
    val on = automatic.text("state") != "disabled"
    val update = selected?.optJSONObject("update_action")
    val changes = on && update?.optBoolean("enabled") == true
    val action = if (changes) update else selected?.optJSONObject("setup_action")
    val blocked = actions.busy != null || stale ||
        !funding.obj("capabilities").optBoolean("can_manage_automatic_top_up")
    NessieSheet(
        title = session.famBilling("autoTopUp.title"), isPresented = true,
        onClose = { if (actions.busy == null) close() }, size = NessieSheetSize.Large,
    ) {
        FamilyPlanNote(automatic.text("description"))
        if (on) {
            FamilyPlanNote(session.famBilling(
                "autoTopUp.chargedThisMonth", "amount" to automatic.obj("charged_this_month").text("display")))
        }
        NessieSection(title = session.famBilling("autoTopUp.options")) {
            options.forEach { option ->
                key(id(option)) {
                    NessieChoiceRow(
                        session.familyReloadSentence(option), isSelected = selected === option,
                        onClick = { chosen = id(option) }, kind = NessieChoiceKind.Single, enabled = !blocked,
                    )
                }
            }
        }
        if (action != null && selected != null) {
            if (!action.optBoolean("enabled") && action.text("disabled_reason").isNotEmpty()) {
                FamilyPlanNote(action.text("disabled_reason"))
            }
            NessiePageMargin {
                NessieButton(action.text("label"), {
                    val verb = if (changes) "select" else "setup"
                    send(
                        "/credits/auto-top-up/options/${segment(id(selected))}/$verb",
                        familyBillingContext(action),
                    )
                }, variant = NessieButtonVariant.Primary, enabled = action.optBoolean("enabled") && !blocked)
            }
        }
        listOf("recover_action" to "recover", "disable_action" to "disable").forEach { (field, verb) ->
            val extra = automatic.optJSONObject(field)
            if (extra?.optBoolean("enabled") == true) {
                NessiePageMargin {
                    NessieButton(
                        extra.text("label"), { send("/credits/auto-top-up/$verb", familyBillingContext(extra)) },
                        variant = NessieButtonVariant.Secondary, enabled = !blocked,
                    )
                }
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
        if (stale) FamilyReviewOptions(session, close)
    }
}
