package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The organisation's bill, credits, plan and add-ons. */
@Composable
internal fun OrgBillingManager(session: AdminSession) {
    val checkout = rememberOrgCheckout(session)
    var revision by remember { mutableIntStateOf(0) }
    OrgCheckoutPanel(session, checkout) { revision++ }
    OrgBillingRegion(session, changed = { revision++ })
    OrgLoaded(session, OrgBillings.path(session, "/overview"),
        session.adminText("billing.overview.unavailable")) { answer, reload ->
        // The first composition already read the overview; only a later change reads it again.
        val shown = remember { revision }
        LaunchedEffect(revision) { if (revision != shown) reload() }
        val data = answer.obj("data")
        val parts = data.obj("sections")
        val scope = data.obj("financial_scope")
        Attention(session, parts.obj("attention"))
        Balance(session, parts.obj("credits"), reload)
        Bill(session, parts.obj("accrued_bill"), scope.text("mode"), reload)
        OrgBillingPart(session, session.adminText("billing.credits.buyCredits"), parts.obj("funding"), reload) {
            OrgFunding(session, checkout, it, reload)
        }
        OrgBillingPart(session, session.adminText("billing.statement.yourPlan"), parts.obj("subscription"),
            reload) { OrgPlan(session, checkout, it, reload) }
        OrgAddons(session, checkout, scope, reload)
        OrgBillingPart(session, session.adminText("billing.overview.history"), parts.obj("history"), reload) {
            History(session, it, scope.text("mode"))
        }
    }
}

@Composable
private fun Attention(session: AdminSession, part: JSONObject) {
    if (part.text("state") != "confirmed") return
    for (entry in part.rows("data")) {
        val kind = entry.text("kind")
        key(kind) { OrgNote(session.adminText("billing.credits.attention.${kind}"), NessieTone.Warning) }
    }
}

@Composable
private fun Balance(session: AdminSession, part: JSONObject, reload: () -> Unit) =
    OrgBillingPart(session, session.adminText("billing.credits.balance"), part, reload) { credits ->
        val reserved = credits.obj("reserved_credits")
        NessieSection(title = session.adminText("billing.credits.balance"),
            footer = part.text("message") + " " + OrgBillings.asOf(session, credits.text("as_of"))) {
            NessieListRow(credits.obj("spendable_balance").text("display"),
                subtitle = if (reserved.text("credits") == "0") null
                else session.adminText("billing.overview.reserved", "amount" to reserved.text("display")),
                leading = NessieRowLeading.Icon(NessieIconName.Credits, NessieTone.Accent), isEmphasized = true)
        }
        val status = credits.obj("billing_status")
        if (status.text("settlement_state") != "current") OrgNote(status.text("message"), NessieTone.Warning)
    }

@Composable
private fun Bill(session: AdminSession, part: JSONObject, mode: String, reload: () -> Unit) =
    OrgBillingPart(session, session.adminText("billing.overview.billToday"), part, reload) { bill ->
        val totals = bill.rows("totals").joinToString(" · ") { it.obj("total_due").text("display") }
        NessieSection(title = session.adminText("billing.overview.billToday"),
            footer = part.text("message") + " " + OrgBillings.asOf(session, bill.text("as_of"))) {
            NessieListRow(totals.ifEmpty { session.adminText("billing.statement.totalUnavailable") },
                subtitle = listOfNotNull(session.adminText("billing.overview.organisation"),
                    OrgBillings.mode(session, mode)).joinToString(" · "), isEmphasized = true)
            for (line in bill.rows("lines")) key(line.id) {
                NessieValueRow(line.text("label"), line.obj("amount").text("display"))
            }
        }
    }

@Composable
private fun History(session: AdminSession, history: JSONObject, current: String) {
    val modes = listOf(current) + history.rows("captured_sources").map { it.text("mode") }
    NessieSection(title = session.adminText("billing.overview.history")) {
        for (mode in modes.distinct()) key(mode) {
            val other = if (mode == current) null else OrgBillings.mode(session, mode)
            NessieListRow(session.adminText("billing.cycles.view"), subtitle = other,
                leading = NessieRowLeading.Icon(NessieIconName.Calendar), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/billing/cycles?billing_mode=" + adminQuery(mode)) })
            NessieListRow(session.adminText("billing.invoices.view"), subtitle = other,
                leading = NessieRowLeading.Icon(NessieIconName.File), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/billing/invoices?billing_mode=" + adminQuery(mode)) })
        }
    }
}

/** The European Union, the other EEA members and Switzerland. */
private val europe = setOf("AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT",
    "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "CH")

/** The region that leads: the billing country's, then where this session was seen, then the phone's own. */
private fun detected(session: AdminSession, region: JSONObject): String {
    if (region.text("suggested_from") == "billing_country") return region.text("suggested_region")
    val country = session.viewer.raw.text("detectedCountry").ifEmpty { java.util.Locale.getDefault().country }
    return if (country == "GB") "UK" else if (country in europe) "EUROPE" else "US"
}

/**
 * The currency an organisation is billed in, chosen once by an owner or admin. [asksOnly] leaves out the
 * currency once it is chosen, where it would only be noise.
 */
@Composable
internal fun OrgBillingRegion(session: AdminSession, asksOnly: Boolean = false, changed: () -> Unit) =
    OrgLoaded(session, OrgBillings.BASE + "/region", session.adminText("billing.region.loadFailed")) {
            answer, reload ->
        val region = answer.obj("data")
        val chosen = region.text("region")
        when {
            chosen.isNotEmpty() -> if (!asksOnly) NessieSection {
                NessieValueRow(session.adminText("billing.region.title"),
                    session.adminText("billing.region.names.${chosen}") + " · " + region.text("currency"))
            }
            region.optBoolean("can_set") -> RegionChoice(session, region) {
                reload()
                changed()
            }
            else -> OrgNote(session.adminText("billing.region.managerChooses"))
        }
    }

@Composable
private fun RegionChoice(session: AdminSession, region: JSONObject, chosen: () -> Unit) {
    val action = rememberOrgAction()
    if (session.query["billing_region"] == "unset") NessiePageMargin {
        NessieNotice(session.adminText("billing.region.unsetBody"),
            title = session.adminText("billing.region.unsetTitle"), tone = NessieTone.Warning)
    }
    OrgNote(session.adminText("billing.region.explanation") + " " + session.adminText("billing.region.permanent"))
    for (option in listOf("UK", "US", "EUROPE")) key(option) {
        OrgButton(session.adminText("billing.region.billIn.${option}"), primary = option == detected(session, region),
            enabled = !action.busy) {
            action.run("region", { OrgBillings.message(session, it) }) {
                session.post(OrgBillings.BASE + "/region", orgBody("region" to option))
                chosen()
            }
        }
    }
    OrgProblem(session, action)
}
