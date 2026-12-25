package works.nessie.chat

import android.os.SystemClock
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.UUID
import works.nessie.ui.*

private data class RecordFinanceAccess(
    val binding: JSONObject, val reference: Map<String, String>, val client: JSONObject,
    val drafts: JSONObject?, val context: JSONObject,
) {
    fun matches(other: RecordFinanceAccess) = reference == other.reference && binding.financeSame(other.binding) &&
        client.opt("recordVersion") == other.client.opt("recordVersion") &&
        client.text("schemaVersion") == other.client.text("schemaVersion") &&
        context.obj("ledger").financeSame(other.context.obj("ledger")) &&
        context.rows("admittedActions").map { it.text("resourceType") to it.text("action") }.toSet() ==
        other.context.rows("admittedActions").map { it.text("resourceType") to it.text("action") }.toSet() &&
        (drafts == null && other.drafts == null || drafts?.obj("actions")?.financeSame(other.drafts?.obj("actions")) == true)
}

internal fun JSONObject.financeSame(other: JSONObject?): Boolean {
    if (other == null || length() != other.length()) return false
    return keys().asSequence().all { key -> other.has(key) && financeValuesMatch(opt(key), other.opt(key)) }
}

private fun financeValuesMatch(left: Any?, right: Any?): Boolean = when (left) {
    is JSONObject -> left.financeSame(right as? JSONObject)
    is org.json.JSONArray -> right is org.json.JSONArray && left.length() == right.length() &&
        (0 until left.length()).all { financeValuesMatch(left.opt(it), right.opt(it)) }
    else -> left == right
}

private fun isUuid(value: String) = runCatching { UUID.fromString(value).toString().equals(value, true) }
    .getOrDefault(false)

@Composable
internal fun RecordFinance(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    schema: JSONObject, id: String, role: String,
) {
    val authority = schema.text("authorityId")
    if (scope.provider != "deepcrm" || role !in setOf("person", "business") ||
        listOf(session.route.organization, scope.team, authority).any { !isUuid(it) } ||
        listOf(scope.objectId, id).any { segment(it).isEmpty() || it.length > 200 || it.any(Char::isISOControl) }) return
    val revision = LocalGrantRevision.current
    var showing by remember(session.route.owner, revision, id) { mutableStateOf(session.clientsParam("section") == "finance") }
    val visibility = visibleReadKey() ?: return
    val admitted = readPage(Triple(session.route.owner, revision, visibility), actions.version) { financePilot(session) }
    if (admitted.value != true) return
    fun text(key: String) = session.copy.text("ClientsRecordFinance", key)
    PageButton(session.records("finance")) { showing = !showing }
    if (!showing) return
    var access by remember(session.route.owner, revision, id, visibility) { mutableStateOf<RecordFinanceAccess?>(null) }
    var failed by remember(session.route.owner, revision, id, visibility) { mutableStateOf(false) }
    var summary by remember(session.route.owner, revision, id, visibility) { mutableStateOf<RecordFinanceSummary?>(null) }
    var tooMany by remember(session.route.owner, revision, id, visibility) { mutableStateOf(false) }
    var expiry by remember(session.route.owner, revision, id, visibility) { mutableLongStateOf(0L) }
    LaunchedEffect(session.route.owner, revision, id, actions.version, visibility) {
        var previous: JSONObject? = null
        while (session.active()) {
            access = null
            summary = null
            tooMany = false
            failed = false
            val expires = SystemClock.elapsedRealtime() + 30_000
            try {
                val data = resolveRecordFinance(session, scope, authority, id, role)
                require(previous == null || data.binding.financeSame(previous))
                require(SystemClock.elapsedRealtime() < expires)
                previous = data.binding
                val ledger = data.context.obj("ledger").id
                val canRead = data.context.rows("admittedActions").filter { it.text("action") == "view" }
                    .map { it.text("resourceType") }.toSet()
                val balances = if (ledger.isNotEmpty() && canRead.containsAll(
                        listOf("finance_invoice", "finance_credit", "finance_settlement"))) {
                    try {
                        readRecordFinanceBalances(session, data.reference, ledger, expires,
                            canRead.containsAll(listOf("finance_forecast", "finance_issuer")))
                    } catch (cancelled: kotlinx.coroutines.CancellationException) {
                        throw cancelled
                    } catch (_: RecordFinanceTooMany) {
                        tooMany = true
                        null
                    } catch (_: Exception) { null }
                } else null
                require(data.matches(resolveRecordFinance(session, scope, authority, id, role)))
                require(SystemClock.elapsedRealtime() < expires)
                summary = balances
                expiry = expires
                access = data
                delay((expires - 5_000 - SystemClock.elapsedRealtime()).coerceAtLeast(0))
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed = true
                break
            }
        }
    }
    if (failed) {
        NessieErrorState(text("state.unavailable"), onRetry = actions::refresh)
        // A record Finance cannot match still leads to the team's Finance, as on the web.
        ClientsLink(session.finance("financeNativeSummary.allFinance")) { session.open("/finance") }
    }
    val data = access
    if (data == null) {
        if (!failed) NessieSpinner(label = session.copy("Loading…"))
        return
    }
    if (SystemClock.elapsedRealtime() >= expiry) return
    fun open(path: String) {
        actions.submit("finance", text("live.states.source_changed")) {
            require(SystemClock.elapsedRealtime() < expiry)
            val latest = resolveRecordFinance(session, scope, authority, id, role)
            require(data.matches(latest) && SystemClock.elapsedRealtime() < expiry)
            session.open(path)
        }
    }
    PageNote(data.client.text("displayName").ifEmpty { text("live.unnamedClient") })
    data.client.visibleFinanceContacts().forEach { (label, value) ->
        NessieListRow(title = label, subtitle = value)
    }
    val link = CustomerLink(data.reference)
    ClientsLink(text("live.openFinance")) { open(link.financePath) }
    if (data.drafts != null) ClientsLink(text("drafts.clientDrafts")) { open(link.drafts) }
    val admittedViews = data.context.rows("admittedActions").filter { it.text("action") == "view" }
        .map { it.text("resourceType") }.toSet()
    listOf("invoice" to "invoices", "credit" to "credits", "settlement" to "settlements").forEach { (resource, page) ->
        if ("finance_$resource" in admittedViews) ClientsLink(text(page)) {
            open(link.inventory(resource))
        }
    }
    if (admittedViews.isEmpty()) PageNote(text("state.denied"))
    else if (data.context.isNull("ledger")) PageNote(text("state.noLedger"))
    else {
        val balances = summary
        if (balances == null) PageNote(text(if (tooMany) "state.tooMany" else "state.unavailable"))
        else RecordFinanceBalances(session, balances)
    }
}

private fun PageSession.financeSelected(value: JSONObject) =
    value.text("organizationId") == route.organization && value.text("teamId") == route.team

private suspend fun financePilot(session: PageSession): Boolean {
    val me = session.get("/api/auth/me")
    val user = me.obj("user")
    return session.route.user.isNotEmpty() && user.id == session.route.user &&
        user.optBoolean("superAdmin") && session.financeSelected(me.obj("context"))
}

private suspend fun resolveRecordFinance(
    session: PageSession, scope: ClientsRecordScope, authority: String, id: String, role: String,
): RecordFinanceAccess {
    require(financePilot(session))
    fun provenance(value: JSONObject) = value.text("source") == scope.provider &&
        value.text("visibility") == "current_viewer" && value.text("financialRecords") == "unavailable" &&
        value.text("authorityVersion").isNotEmpty() && value.text("catalogSchemaVersion").isNotEmpty()
    val root = "/api/v1/finance"
    val caps = session.get("$root/clients/capabilities")
    val binding = caps.obj("binding")
    val admitted = caps.rows("roles").single { it.text("role") == role }
    require(caps.text("state") == "ready" && session.financeSelected(binding) &&
        binding.text("provider") == scope.provider && binding.text("authorityId") == authority &&
        isUuid(binding.text("authorityBindingId")) && isUuid(binding.text("namespaceId")) &&
        admitted.text("state") == "ready" && admitted.text("nativeObjectId") == scope.objectId &&
        admitted.text("schemaVersion").isNotEmpty() && provenance(caps.obj("provenance")))
    val reference = mapOf("organizationId" to session.route.organization, "teamId" to scope.team,
        "provider" to scope.provider, "authorityBindingId" to binding.text("authorityBindingId"),
        "nativeObjectId" to scope.objectId, "nativeRecordId" to id)
    val resolved = session.get(clientsQuery("$root/clients/resolve", *reference.toList().toTypedArray()))
    val client = resolved.obj("client")
    val source = resolved.obj("provenance")
    require(resolved.obj("binding").financeSame(binding) && client.obj("reference").financeSame(JSONObject(reference)) &&
        client.text("role") == role && client.text("schemaVersion") == admitted.text("schemaVersion") &&
        client.optJSONArray("contactFields") != null && client.optJSONArray("redactedKeys") != null &&
        provenance(source) && listOf("authorityVersion", "catalogSchemaVersion").all {
            source.text(it) == caps.obj("provenance").text(it)
        })
    val drafts = try {
        session.get("$root/drafts/capabilities").also { rights ->
            require(session.financeSelected(rights) && rights.optInt("contractVersion") == 1 &&
                listOf("create", "edit", "revoke").all { rights.obj("actions").opt(it) is Boolean })
        }
    } catch (_: PageFailure) { null }
    val context = session.get("$root/native/context")
    require(session.financeSelected(context) && context.optInt("contractVersion") == 1 &&
        context.text("effects") == "unavailable" && context.text("customerAvailability") == "not_asserted" &&
        context.optJSONArray("admittedActions") != null &&
        (context.isNull("ledger") || isUuid(context.obj("ledger").id)))
    require(financePilot(session))
    return RecordFinanceAccess(binding, reference, client, drafts, context)
}


@Composable
internal fun RecordFinanceBalances(session: PageSession, summary: RecordFinanceSummary, team: Boolean = false) {
    fun text(key: String) = session.copy.text("ClientsRecordFinance", key)
    fun money(currency: String, value: BigDecimal) = NumberFormat.getNumberInstance(session.copy.locale).apply {
        minimumFractionDigits = recordFinanceScales.getValue(currency)
        maximumFractionDigits = minimumFractionDigits
    }.format(value)
    NessieSection(title = text("recordedTitle")) {
        PageNote(if (team) session.finance("financeNativeSummary.teamFilter") else text("clientFilter"))
        PageNote(text("coverage"))
        if (summary.amounts.isEmpty()) PageNote(text("empty"))
        (summary.amounts.keys + summary.net.orEmpty().keys).sorted().forEach { currency ->
            val amounts = summary.amounts[currency] ?: RecordFinanceAmounts()
            PageNote(currency)
            NessieListRow(title = text("invoiceBalance"), meta = money(currency, amounts.outstanding))
            NessieListRow(title = text("payments"), meta = money(currency, amounts.payments))
            NessieListRow(title = text("creditsApplied"), meta = money(currency, amounts.credits))
            summary.net?.let {
                NessieListRow(title = text("netPosition"), meta = money(currency, it[currency] ?: BigDecimal.ZERO))
            }
        }
        if (!team) PageNote(text(if (summary.net == null) "netUnavailable" else "netBasis"))
        PageNote(session.copy.text("ClientsRecordFinance", "asOf", "date" to session.copy.date(summary.knownThrough)))
        PageNote(text("scheduleTitle"))
        val schedule = summary.schedule
        if (!team && schedule == null) PageNote(session.finance("financeNativeSummary.disputesMissing"))
        if (schedule == null) PageNote(text("scheduleUnavailable"))
        else if (schedule.isEmpty()) PageNote(text("scheduleEmpty"))
        else {
            val date = java.text.DateFormat.getDateInstance(java.text.DateFormat.MEDIUM, session.copy.locale)
                .apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }
            schedule.forEach { group ->
                PageNote(group.currency)
                group.facts.forEach { (label, amount) ->
                    NessieListRow(title = text(label), meta = money(group.currency, amount))
                }
                group.buckets.forEach { bucket ->
                    // A bucket ends where the next one starts, so its last day is the one before, as on the web.
                    val last = java.util.Date(bucket.end.time - 86_400_000L)
                    NessieListRow(title = session.copy.text("ClientsRecordFinance", "bucket",
                        "start" to date.format(bucket.start), "end" to date.format(last)),
                        meta = money(group.currency, bucket.amount))
                }
            }
        }
    }
}
