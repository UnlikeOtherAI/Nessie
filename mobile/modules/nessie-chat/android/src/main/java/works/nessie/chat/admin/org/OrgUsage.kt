package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import java.text.NumberFormat
import java.util.Currency
import kotlin.math.roundToLong
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Usage and limits: credit budgets, storage quotas, and Nessie's own record of what was used. Each part shows
 * to whoever it is for.
 */
@Composable
internal fun OrgUsage(session: AdminSession) =
    OrgScreen(session, session.adminText("operations.rootPages.usageTitle")) {
        val denied = session.adminText("billing.cycles.managerOnly")
        OrgLoaded(session, OrgBillings.path(session, "/capability"), denied) { answer, _ ->
            if (answer.obj("data").obj("scope").text("userId").isEmpty()) OrgNote(denied, NessieTone.Warning)
            else Budgets(session, answer.obj("data").optBoolean("canManageBilling"))
        }
        if (session.viewer.isOwnerOrAdmin) StorageQuotas(session)
        if (session.viewer.superAdmin) LocalUsage(session)
    }

private const val GIGABYTE = 1_073_741_824.0

/** The largest whole number a JSON reader can hold exactly. */
private const val WHOLE_MAX = 9_007_199_254_740_991.0

private fun dollars(session: AdminSession, amount: Double): String =
    NumberFormat.getCurrencyInstance(session.page.copy.locale)
        .apply { currency = Currency.getInstance("USD") }.format(amount)

/** Fully unpriced usage must not look like it was free. */
private fun estimate(session: AdminSession, row: JSONObject): String {
    val unpriced = row.optLong("unpricedTokens")
    return if (unpriced > 0 && unpriced >= row.optLong("totalTokens"))
        session.adminText("opsBudget.presentation.noPrice") else dollars(session, row.optDouble("estimatedCost", 0.0))
}

/** How much of what the models read came from a cache; null when nothing was read. */
private fun cached(session: AdminSession, row: JSONObject): String? {
    val kept = row.optDouble("cacheReadTokens", 0.0)
    val read = kept + row.optDouble("inputTokens", 0.0)
    if (read <= 0) return null
    return NumberFormat.getPercentInstance(session.page.copy.locale)
        .apply { maximumFractionDigits = 0 }.format(kept / read)
}

private fun bytes(session: AdminSession, bytes: Double): String {
    val units = listOf(session.adminText("opsBudget.presentation.units.B"),
        session.adminText("opsBudget.presentation.units.KB"), session.adminText("opsBudget.presentation.units.MB"),
        session.adminText("opsBudget.presentation.units.GB"), session.adminText("opsBudget.presentation.units.TB"))
    var value = maxOf(0.0, bytes)
    var unit = 0
    while (value >= 1024 && unit < units.lastIndex) {
        value /= 1024
        unit++
    }
    return OrgFormat.number(session, value, if (unit == 0) 0 else if (value >= 10) 1 else 2) + " " + units[unit]
}

/**
 * The credit budgets UnlikeOtherAI holds for this team. Nessie creates none; a billing manager replaces or
 * deletes an older one that stops paid work at its cap.
 */
@Composable
private fun Budgets(session: AdminSession, manages: Boolean) {
    var projects by remember { mutableStateOf(emptyList<JSONObject>()) }
    LaunchedEffect(session.route) {
        try {
            projects = session.envelope("/api/v1/tasks/projects").rows("data")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // A budget of a project then says the project's id.
        }
    }
    OrgLoaded(session, OrgBillings.BASE + "/credit-budgets", session.adminText("billing.budgets.loadError")) {
            answer, reload ->
        val budgets = answer.obj("data").rows("budgets")
        if (budgets.isEmpty()) NessieSection(title = session.adminText("billing.budgets.title"),
            footer = session.adminText("billing.budgets.intro")) {
            NessieListRow(session.adminText("billing.budgets.empty"), titleLines = 3)
        } else OrgNote(session.adminText("billing.budgets.intro"))
        for (budget in budgets) key(budget.text("policy_id")) {
            val scope = budget.text("scope_id")
            Budget(session, budget, when (budget.text("scope_type")) {
                "project" -> projects.firstOrNull { it.id == scope }?.text("name") ?: scope
                "run" -> scope
                else -> ""
            }, manages, reload)
        }
    }
}

/** The rules Nessie writes. Neither stops paid work. */
private val budgetRules = listOf("off", "unlimited")

private fun ruleName(session: AdminSession, mode: String) = session.adminText("billing.budgets.mode.${mode}")

@Composable
private fun Budget(
    session: AdminSession, budget: JSONObject, subject: String, manages: Boolean, reload: () -> Unit,
) {
    val action = rememberOrgAction()
    var chosen by remember { mutableStateOf<String?>(null) }
    var deleting by remember { mutableStateOf(false) }
    val mode = chosen ?: budget.text("mode")
    val scope = budget.text("scope_type")
    val period = budget.text("period")
    val name = listOf(session.adminText("billing.budgets.scope.${scope}"),
        session.adminText("billing.budgets.period.${period}"), subject).filter(String::isNotEmpty).joinToString(" · ")
    fun write(work: suspend () -> Unit) = action.run("budget", {
        // Refused: the row goes back to what is stored, read again after somebody else's change.
        chosen = null
        reload()
        if (it.orgStatus == 409) session.adminText("common.autosave.conflict")
        else session.adminText("billing.budgets.saveError")
    }) {
        work()
        reload()
    }
    NessieSection(footer = if (manages && mode !in budgetRules) session.adminText("billing.budgets.olderHint")
        else null) {
        OrgMenuRow(if (!manages || action.busy) emptyList() else listOf(
            NessieMenuItem(session.adminText("billing.budgets.delete"), icon = NessieIconName.Trash,
                destructive = true) { deleting = true })) {
            NessieListRow(name, subtitle = budgetDetail(session, budget, mode), subtitleLines = 6)
        }
    }
    if (manages) OrgSelect(session.adminText("billing.budgets.modeFor", "budget" to name), mode,
        ((if (mode in budgetRules) emptyList() else listOf(mode)) + budgetRules)
            .map { NessieOption(it, ruleName(session, it)) }) { rule ->
        chosen = rule
        write {
            val body = orgBody("scope_type" to scope, "period" to period, "mode" to rule, "limit_credits" to null,
                "warn_threshold_percent" to 100, "degrade_model" to null, "degrade_provider" to null,
                "expected_version" to budget.optInt("version"))
            if (scope == "project" || scope == "run") body.put("scope_id", budget.text("scope_id"))
            session.put(OrgBillings.BASE + "/credit-budgets", body)
        }
    }
    OrgSaved(session, action)
    NessieConfirm(deleting, session.adminText("billing.budgets.deleteTitle"),
        session.adminText("billing.budgets.delete"), session.adminText("common.cancel"), onConfirm = {
            deleting = false
            write {
                session.delete(OrgBillings.BASE + "/credit-budgets/" + segment(budget.text("policy_id")),
                    orgBody("expected_version" to budget.optInt("version")))
            }
        }, onDismiss = { deleting = false }, message = session.adminText("billing.budgets.deleteBody"))
}

private fun budgetDetail(session: AdminSession, budget: JSONObject, mode: String): String {
    fun credits(field: String) = OrgFormat.decimal(session, budget.text(field))
    val capped = budget.text("limit_credits").isNotEmpty()
    val rule = listOfNotNull(ruleName(session, mode),
        if (capped) session.adminText("billing.budgets.limit", "amount" to credits("limit_credits")) else null)
    return listOfNotNull(rule.joinToString(" · "), session.adminText("billing.budgets.spentHeld",
        "spent" to credits("spent_credits"), "held" to credits("held_credits")), when {
        !capped -> null
        budget.text("remaining_credits").isEmpty() -> session.adminText("billing.budgets.unknownRemaining")
        else -> session.adminText("billing.budgets.remaining", "amount" to credits("remaining_credits"))
    }).joinToString("\n")
}

/** How much each place may store, beside what it does. */
@Composable
private fun StorageQuotas(session: AdminSession) = OrgLoaded(session, "/api/v1/billing-platform/storage/quotas",
    session.adminText("billing.storage.loadError")) { answer, reload ->
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    NessieSection(title = session.adminText("billing.storage.title"),
        footer = session.adminText("billing.storage.intro")) {
        for (quota in answer.obj("data").rows("quotas")) key(quota.text("scopeType"), quota.text("scopeId")) {
            NessieListRow(quota.text("name"), subtitle = session.adminText("billing.storage.used",
                "used" to bytes(session, quota.text("usedBytes").toDoubleOrNull() ?: 0.0),
                "limit" to (quota.text("limitBytes").toDoubleOrNull()?.let { bytes(session, it) }
                    ?: session.adminText("billing.storage.unlimited"))),
                accessory = NessieRowAccessory.Chevron, onClick = { editing = quota })
        }
    }
    editing?.let { quota ->
        NessieSheet(quota.text("name"), isPresented = true, onClose = { editing = null }) {
            StorageLimit(session, quota) {
                editing = null
                reload()
            }
        }
    }
}

@Composable
private fun StorageLimit(session: AdminSession, quota: JSONObject, saved: () -> Unit) {
    val action = rememberOrgAction()
    var typed by remember {
        mutableStateOf(quota.text("limitBytes").toDoubleOrNull()?.div(GIGABYTE)
            ?.let { if (it == it.roundToLong().toDouble()) it.roundToLong().toString() else it.toString() }.orEmpty())
    }
    var invalid by remember { mutableStateOf(false) }
    OrgField(session.adminText("billing.storage.limitFor", "scope" to quota.text("name")), typed, {
        typed = it
        invalid = false
    }, help = session.adminText("billing.storage.limitLabel"),
        error = if (invalid) session.adminText("billing.storage.limitInvalid") else null, placeholder = "GB",
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Decimal))
    OrgProblem(session, action)
    OrgButton(session.adminText("common.save"), primary = true, loading = action.busy) {
        val text = typed.trim().replace(',', '.')
        val limit = text.toDoubleOrNull()?.times(GIGABYTE)?.takeIf { it in 0.0..WHOLE_MAX }
        invalid = text.isNotEmpty() && limit == null
        if (!invalid) action.run("limit", { session.adminText("billing.storage.saveError") }) {
            val body = orgBody("scopeType" to quota.text("scopeType"),
                "limitBytes" to limit?.roundToLong()?.toString())
            if (quota.text("scopeType") == "project") body.put("scopeId", quota.text("scopeId"))
            session.put("/api/v1/billing-platform/storage/quotas", body)
            saved()
        }
    }
}

private val usageSubjects = listOf("team", "agent", "person")
private val usagePeriods = listOf("week", "month", "year")
private val usageLinks = Regex("</?(?:billing|modelPricing)>")

/** What each team, agent or person used, from Nessie's own records, for whoever runs this install. */
@Composable
private fun LocalUsage(session: AdminSession) {
    var by by remember { mutableStateOf(session.query["by"]?.takeIf { it in usageSubjects } ?: "team") }
    var period by remember { mutableStateOf(session.query["period"]?.takeIf { it in usagePeriods } ?: "month") }
    // The web links two words of this sentence; here the links are rows of their own.
    NessieSection(title = session.adminText("operations.telemetry.localUsage.title"),
        footer = session.adminText("operations.telemetry.localUsage.description").replace(usageLinks, "")) {
        NessieListRow(session.adminText("opsBudget.pricing.title"),
            leading = NessieRowLeading.Icon(NessieIconName.Pricing), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/advanced/pricing") })
        NessieListRow(session.adminText("billing.title"),
            leading = NessieRowLeading.Icon(NessieIconName.Credits), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/billing") })
    }
    NessieTabStrip(by, { by = it }, usageSubjects.map {
        NessieTab(it, session.adminText("operations.telemetry.localUsage.by.${it}"))
    })
    NessiePageMargin {
        NessieSegmentedControl(session.adminText("operations.telemetry.localUsage.periodLabel"), period,
            { period = it }, usagePeriods.map {
                NessieOption(it, session.adminText("operations.telemetry.localUsage.period.${it}"))
            })
    }
    OrgLoaded(session, "/api/v1/billing-platform/ledger/usage?by=$by&period=$period",
        session.adminText("operations.telemetry.localUsage.loadFailed")) { answer, _ ->
        UsageAnswer(session, answer.obj("data"), by)
    }
}

@Composable
private fun UsageAnswer(session: AdminSession, data: JSONObject, by: String) {
    val span = data.text("period")
    val phrase = session.adminText("operations.telemetry.localUsage.periodPhrase.${span}")
    val rows = data.rows("rows")
    NessieSection {
        NessieListRow(session.adminText("operations.telemetry.localUsage.totalDescription",
            "tokens" to tokens(session, data, "totalTokens"), "period" to phrase,
            "amount" to dollars(session, data.optDouble("estimatedCost", 0.0))),
            subtitle = cached(session, data)?.let {
                session.adminText("operations.telemetry.localUsage.cacheDescription", "share" to it,
                    "tokens" to tokens(session, data, "cacheReadTokens"))
            }, titleLines = 4, subtitleLines = 4)
    }
    if (data.optLong("unpricedTokens") > 0) NessiePageMargin {
        NessieNotice(session.adminText("operations.telemetry.localUsage.unpricedNotice",
            "count" to tokens(session, data, "unpricedTokens")), tone = NessieTone.Warning) {
            NessieButton(session.adminText("operations.telemetry.localUsage.setPrice"),
                { session.open("/admin/advanced/pricing") }, size = NessieButtonSize.Compact)
        }
    }
    if (rows.isEmpty()) NessieEmptyState(session.adminText("operations.telemetry.localUsage.empty",
        "period" to phrase), icon = NessieIconName.BarChart)
    else OrgPaged(session, rows) { shown ->
        NessieSection {
            for (row in shown) key(row.text("kind"), row.text("id")) { UsageRow(session, row, by) }
        }
    }
}

@Composable
private fun UsageRow(session: AdminSession, row: JSONObject, by: String) {
    val kind = row.text("kind")
    val id = if (kind == "named" && row.text("name").isNotEmpty()) row.text("id") else ""
    val place = when (by) {
        "agent" -> "/admin/agents/"
        "team" -> "/admin/teams/"
        else -> ""
    }
    val open = { session.open(place + segment(id)) }
    NessieDataRow(usageName(session, row, by), subtitle = if (kind == "private_agents")
        session.adminText("operations.telemetry.localUsage.privateNames") else null,
        amount = estimate(session, row), cells = listOf(
            NessieDataCell(session.adminText("operations.telemetry.localUsage.title"),
                session.adminText("operations.telemetry.localUsage.tokensCount",
                    "count" to tokens(session, row, "totalTokens"))),
            NessieDataCell(session.adminText("operations.telemetry.localUsage.fromCache"),
                cached(session, row) ?: "—")), onClick = open.takeIf { id.isNotEmpty() && place.isNotEmpty() })
}

private fun usageName(session: AdminSession, row: JSONObject, by: String): String {
    val kind = row.text("kind")
    if (kind == "named") return row.text("name")
        .ifEmpty { session.adminText("operations.telemetry.localUsage.unnamed") }
    val title = session.adminText("operations.telemetry.localUsage.rows.${by}.${kind}")
    if (kind != "private_agents" || row.optInt("count") <= 0) return title
    return title + " " + session.adminText("operations.telemetry.localUsage.privateAgentsCount",
        "count" to tokens(session, row, "count"))
}

private fun tokens(session: AdminSession, row: JSONObject, field: String): String =
    OrgFormat.number(session, row.optDouble(field, 0.0))
