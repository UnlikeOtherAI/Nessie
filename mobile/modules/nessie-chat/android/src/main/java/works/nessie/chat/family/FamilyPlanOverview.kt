package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The organisation's billing as the billing service writes it. Every amount and every state line
 * is the server's; nothing is added up or worded here.
 */
@Composable
internal fun FamilyPlanOverview(session: PageSession, data: JSONObject, addons: JSONObject?, reload: () -> Unit) {
    val sections = data.obj("sections")
    // A family is one team, so only a trial billing account is worth a line.
    if (data.obj("financial_scope").text("mode") == "sandbox") FamilyPlanNote(session.famBilling("overview.sandbox"))
    val attention = sections.obj("attention")
    if (attention.text("state") == "confirmed") {
        val lines = attention.rows("data").map { session.famBilling("credits.attention." + it.text("kind")) }
        if (lines.isNotEmpty()) {
            NessiePageMargin { NessieNotice(lines.joinToString("\n"), tone = NessieTone.Warning) }
        }
    }
    FamilyPlanSection(session, sections.obj("accrued_bill"), "overview.billToday", reload) {
        FamilyPlanBill(session, sections.obj("accrued_bill"))
    }
    FamilyPlanSection(session, sections.obj("credits"), "credits.balance", reload) {
        FamilyPlanCredits(session, sections.obj("credits"))
    }
    FamilyPlanSection(session, sections.obj("funding"), "credits.buyCredits", reload) {
        FamilyPlanFunding(session, sections.obj("funding").obj("data"), reload)
    }
    FamilyPlanSection(session, sections.obj("subscription"), "statement.yourPlan", reload) {
        FamilyPlanSubscription(session, sections.obj("subscription").obj("data"), reload)
    }
    FamilyPlanAddons(session, addons, reload)
    FamilyPlanSection(session, sections.obj("history"), "overview.history", reload) {
        FamilyPlanHistory(session, sections.obj("history").obj("data"), data.obj("financial_scope").text("mode"))
    }
}

/**
 * The rows the team billing page lists. Both open its own screens, where an invoice is saved
 * or opened by the system.
 */
@Composable
private fun FamilyPlanHistory(session: PageSession, history: JSONObject, mode: String) {
    val others = history.rows("captured_sources").map { it.text("mode") }.filter { it != mode }
    NessieSection(title = session.famBilling("overview.history")) {
        FamilyPlanHistoryRows(session, mode, "")
        others.forEach { other ->
            key(other) {
                FamilyPlanHistoryRows(session, other, " · " + session.famBilling("overview.$other"))
            }
        }
    }
}

@Composable
private fun FamilyPlanHistoryRows(session: PageSession, mode: String, suffix: String) {
    NessieListRow(
        session.famBilling("cycles.view") + suffix, accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("/admin/billing/cycles?billing_mode=$mode") },
    )
    NessieListRow(
        session.famBilling("invoices.view") + suffix, accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("/admin/billing/invoices?billing_mode=$mode") },
    )
}

/** A confirmed read, or the service's own reason it is not, with a retry when it is unavailable. */
@Composable
private fun FamilyPlanSection(
    session: PageSession, section: JSONObject, title: String, reload: () -> Unit, content: @Composable () -> Unit,
) {
    if (section.text("state") == "confirmed") return content()
    NessieSection(title = session.famBilling(title)) {
        FamilyPlanFacts {
            FamilyPlanLine(section.text("message"))
            if (section.text("state") == "unavailable") {
                NessieButton(session.famBilling("cycles.retry"), reload, variant = NessieButtonVariant.Secondary)
            }
        }
    }
}

@Composable
private fun FamilyPlanBill(session: PageSession, section: JSONObject) {
    val bill = section.obj("data")
    NessieSection(title = session.famBilling("overview.billToday")) {
        FamilyPlanFacts {
            val totals = bill.rows("totals")
            if (totals.isEmpty()) NessieText(session.famBilling("statement.totalUnavailable"))
            totals.forEach { NessieText(it.obj("total_due").text("display"), role = NessieTextRole.Title) }
            FamilyPlanLine(session.famBilling("overview.asOf", "time" to session.familyBillingTime(bill.text("as_of"))))
            FamilyPlanLine(section.text("message"))
        }
        bill.rows("lines").forEach { line ->
            key(line.id) { NessieListRow(line.text("label"), meta = line.obj("amount").text("display")) }
        }
    }
}

@Composable
private fun FamilyPlanCredits(session: PageSession, section: JSONObject) {
    val credits = section.obj("data")
    val reserved = credits.obj("reserved_credits")
    val status = credits.obj("billing_status")
    NessieSection(title = session.famBilling("credits.balance")) {
        FamilyPlanFacts {
            NessieText(credits.obj("spendable_balance").text("display"), role = NessieTextRole.Title)
            FamilyPlanLine(
                session.famBilling("overview.asOf", "time" to session.familyBillingTime(credits.text("as_of"))),
            )
            FamilyPlanLine(section.text("message"))
            if (reserved.text("credits") != "0") {
                FamilyPlanLine(session.famBilling("overview.reserved", "amount" to reserved.text("display")))
            }
            if (status.text("settlement_state") != "current") FamilyPlanLine(status.text("message"))
        }
    }
}
