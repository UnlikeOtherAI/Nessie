package works.nessie.chat

import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import works.nessie.ui.*

internal const val FINANCE_API = "/api/v1/finance"
internal fun PageSession.finance(key: String, vararg args: Pair<String, Any?>) = copy.text("Finance", key, *args)

internal suspend fun PageSession.financeRead(
    path: String, body: JSONObject? = null, anyBusiness: Boolean = false,
): JSONObject {
    val data = page("$FINANCE_API/" + if (anyBusiness) path else booked(path), body).getJSONObject("data")
    require(data.text("organizationId") == route.organization && data.text("teamId") == route.team)
    return data
}

/** How often the terms were accepted here. On a wide screen the menu beside the page waits for it as well. */
internal object FinanceTermsAcceptance {
    var count by mutableIntStateOf(0)
}

internal data class FinanceAdmission(val sessionId: String, val terms: JSONObject, val superAdmin: Boolean)

/** RAM-only, foreground-scoped Finance admission lease. Never persisted to disk, strictly bounded to
 * 30 seconds from dispatch, only stored once terms are accepted, and wiped on background/revocation. */
internal object FinanceAdmissionLease {
    data class Entry(val admission: FinanceAdmission, val startedAt: Long, val expiry: Long)

    private val lock = Any()
    private val entries = mutableMapOf<String, Entry>()

    private fun key(route: PageRoute, language: String) = listOf(
        route.origin, route.user, route.organization, route.team,
        route.generation, route.revision.toString(), language,
    ).joinToString("|")

    fun valid(session: PageSession, language: String, now: Long = SystemClock.elapsedRealtime()): Entry? =
        valid(session.route, language, session.active(), now)

    fun valid(route: PageRoute, language: String, active: Boolean, now: Long): Entry? {
        if (!active) {
            clear()
            return null
        }
        val cacheKey = key(route, language)
        synchronized(lock) {
            val entry = entries[cacheKey] ?: return null
            if (now >= entry.expiry) {
                entries.remove(cacheKey)
                return null
            }
            return entry
        }
    }

    fun store(
        session: PageSession, language: String, admission: FinanceAdmission,
        startedAt: Long, now: Long = SystemClock.elapsedRealtime(),
    ) = store(session.route, language, session.active(), admission, startedAt, now)

    fun store(
        route: PageRoute, language: String, active: Boolean,
        admission: FinanceAdmission, startedAt: Long, now: Long,
    ) {
        if (!active || !admission.terms.optBoolean("accepted")) return
        val expiry = startedAt + 30_000L
        if (now >= expiry) return
        val cacheKey = key(route, language)
        synchronized(lock) { entries[cacheKey] = Entry(admission, startedAt, expiry) }
    }

    fun clear() {
        synchronized(lock) { entries.clear() }
    }
}

internal suspend fun PageSession.financeAdmission(): FinanceAdmission = withContext(PageReadMode(forceNetwork = true)) {
    val language = if (copy.locale.language == "cs") "cs" else "en"
    val meTask = async { get("/api/auth/me") }
    val termsTask = async { get("$FINANCE_API/terms/status?locale=$language") }
    val me = meTask.await()
    val context = me.getJSONObject("context")
    val sections = context.optJSONArray("allowedSections")
    if (me.obj("user").id != route.user || context.text("teamId") != route.team ||
        context.text("organizationId") != route.organization || context.text("teamInterface") == "family" ||
        (sections != null && (0 until sections.length()).none { sections.optString(it) == "finance" })
    ) {
        termsTask.cancel()
        throw PageFailure("HTTP_403")
    }
    val status = termsTask.await()
    require(validFinanceTerms(status, language))
    FinanceAdmission(me.obj("session").text("sessionId"), status, me.obj("user").optBoolean("superAdmin"))
}

@Composable
internal fun FinancePage(session: PageSession) {
    FinanceBusiness.attach(LocalContext.current.applicationContext)
    val linking = remember(session) { session.namingFinanceRecords() }
    key(session.route.owner, session.route.address) {
        FinanceLeaveGuard(linking) { FinanceFileHost(linking) { AdmittedFinancePage(linking) } }
    }
}

/** How one read of the terms ended: they hold, it failed on the way, or there is nothing more to ask. */
private enum class AdmissionRead { Renewed, Failed, Ended }

@Composable
private fun AdmittedFinancePage(session: PageSession) {
    val visibility = visibleReadKey()
    LaunchedEffect(visibility) {
        if (visibility == null) FinanceAdmissionLease.clear()
    }
    if (visibility == null) {
        NessieSpinner(label = session.finance("cash.loading"))
        return
    }
    key(session.route.owner, session.route.address, LocalGrantRevision.current, visibility) {
        val actions = rememberActions()
        val language = if (session.copy.locale.language == "cs") "cs" else "en"
        val initialLease = remember(session.route.owner, session.route.revision, language) {
            FinanceAdmissionLease.valid(session, language)
        }
        // Terms accepted before this page opened are no reason to pass over its lease.
        val acceptedBefore = remember { FinanceTermsAcceptance.count }
        val reading = actions.version + FinanceTermsAcceptance.count - acceptedBefore
        var admitted by remember { mutableStateOf(initialLease?.admission) }
        var leaseExpiry by remember { mutableLongStateOf(initialLease?.expiry ?: 0L) }
        var failed by remember { mutableStateOf(false) }
        var denied by remember { mutableStateOf(false) }

        LaunchedEffect(leaseExpiry) {
            if (leaseExpiry <= 0L) return@LaunchedEffect
            val deadline = leaseExpiry
            delay((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0))
            if (leaseExpiry == deadline) {
                FinanceAdmissionLease.clear()
                admitted = null
            }
        }

        LaunchedEffect(reading) {
            suspend fun fetch(background: Boolean, start: Long): AdmissionRead {
                return try {
                    val fresh = checkNotNull(withTimeoutOrNull(30_000L) { session.financeAdmission() })
                    check(session.active() && SystemClock.elapsedRealtime() < start + 30_000L)
                    admitted = fresh
                    failed = false
                    denied = false
                    if (fresh.terms.optBoolean("accepted")) {
                        leaseExpiry = start + 30_000L
                        FinanceAdmissionLease.store(session, language, fresh, start)
                        AdmissionRead.Renewed
                    } else {
                        leaseExpiry = 0L
                        FinanceAdmissionLease.clear()
                        AdmissionRead.Ended
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    FinanceAdmissionLease.clear()
                    val isAuthFailure = error.accessLost
                    val lapsed = SystemClock.elapsedRealtime() >= leaseExpiry
                    if (!background || isAuthFailure || lapsed) {
                        admitted = null
                        leaseExpiry = 0L
                        denied = error is PageFailure && error.code == "HTTP_403"
                        failed = true
                        AdmissionRead.Ended
                    } else AdmissionRead.Failed
                }
            }
            var background = false
            if (reading == 0) {
                val leased = FinanceAdmissionLease.valid(session, language)
                if (leased != null) {
                    admitted = leased.admission
                    leaseExpiry = leased.expiry
                    background = true
                    val waitMs = (leased.startedAt + 5_000L - SystemClock.elapsedRealtime()).coerceAtLeast(0)
                    if (waitMs > 0) delay(waitMs)
                } else {
                    admitted = null
                    leaseExpiry = 0L
                    failed = false
                    denied = false
                }
            } else {
                FinanceAdmissionLease.clear()
                admitted = null
                leaseExpiry = 0L
                failed = false
                denied = false
            }
            while (session.active()) {
                val start = SystemClock.elapsedRealtime()
                val read = fetch(background, start)
                if (read == AdmissionRead.Ended || !session.active()) break
                background = true
                // A renewal that failed on the way is tried again while the terms' time still runs.
                val pause = if (read == AdmissionRead.Renewed) 25_000L else 2_000L
                delay((start + pause - SystemClock.elapsedRealtime()).coerceAtLeast(1_000))
            }
        }

        val currentAdmitted = admitted
        FinanceBookScope(session, currentAdmitted?.terms?.optBoolean("accepted") == true) {
            when {
                failed -> FinanceScreen(session, session.finance("title"), actions) {
                    NessieErrorState(session.finance(if (denied) "financeNativeSummary.state.denied" else "terms.loadError"),
                        onRetry = { FinanceAdmissionLease.clear(); actions.refresh() })
                }
                currentAdmitted == null -> NessieSpinner(label = session.finance("cash.loading"))
                // The page beside the menu asks for the terms. The menu follows once they are accepted, as on the web.
                !currentAdmitted.terms.getBoolean("accepted") && LocalPagePalette.current["sidebarPercent"] != null -> Unit
                !currentAdmitted.terms.getBoolean("accepted") -> FinanceTerms(session, currentAdmitted.terms.obj("document"), actions)
                session.uri.path == "/finance/live/month-end" -> FinanceMonthEnd(session)
                (session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "ledger") ||
                    session.uri.pathSegments.getOrNull(2) == "general-ledger" -> FinanceLedger(session)
                session.uri.pathSegments.getOrNull(3) == "transactions" && session.uri.pathSegments.size == 5 ->
                    CashMovement(session)
                session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "labels" -> CashLabels(session)
                session.uri.path == CASH_ROOT + "reports" -> FinanceReports(session)
                // The web redirects the retired cash preferences address to the reporting settings.
                session.uri.path == CASH_ROOT + "preferences" ||
                    (session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "reporting") ->
                    CashReporting(session)
                session.uri.path?.startsWith(CASH_ROOT + "receipts/") == true -> CashReceiptPage(session)
                session.uri.pathSegments.getOrNull(3) in listOf("templates", "schedules") -> CashPlans(session)
                session.uri.path?.startsWith(CASH_ROOT + "suppliers/") == true && session.uri.pathSegments.size == 5 -> Payables(session)
                session.uri.pathSegments.getOrNull(3) == "reconciliation" -> FinanceBank(session)
                session.uri.path == "/admin/finance" && (session.uri.getQueryParameter("section") ?: "banks") == "banks" -> BankConnections(session)
                session.uri.pathSegments.getOrNull(2) == "clients" -> FinanceCustomers(session)
                session.uri.pathSegments.getOrNull(2) == "drafts" || (session.uri.path == "/finance/live/invoices" &&
                    session.uri.getQueryParameter("tab") == "drafts") -> FinanceDrafts(session, currentAdmitted.sessionId)
                session.uri.pathSegments.getOrNull(3) == "preparations" ||
                    (session.uri.path == "/finance/live/invoices" && session.uri.getQueryParameter("tab") == "prepared") -> FinancePreparations(session, currentAdmitted.sessionId)
                session.uri.pathSegments.getOrNull(2) in setOf("invoices", "credits") -> FinanceDocuments(session, currentAdmitted.sessionId)
                session.uri.pathSegments.getOrNull(2) == "settlements" -> FinanceSettlements(session, currentAdmitted.sessionId)
                session.uri.path == "/finance/live/compliance" -> FinanceCompliance(session)
                session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "entities" -> FinanceBusinesses(session)
                session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "access" -> FinanceAccess(session)
                session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") in setOf("employers", "payroll") -> FinancePayrollSetup(session)
                session.uri.path == "/finance/live/issuer" ||
                    (session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "issuer") -> FinanceIssuer(session, currentAdmitted.sessionId)
                session.uri.pathSegments.getOrNull(2) == "payroll" && session.uri.pathSegments.getOrNull(3) != "time" -> StaffPayroll(session)
                session.uri.path == CASH_ROOT + "operations" -> CashLookup(session)
                session.uri.path?.startsWith(CASH_ROOT) == true && session.uri.pathSegments.contains("edit") ->
                    CashEditor(session)
                session.uri.path?.startsWith(CASH_ROOT) == true &&
                    session.uri.getQueryParameter("tab") != "review" -> FinanceCashList(session)
                session.uri.path == "/finance" && LocalPagePalette.current["besideList"] != "true" ->
                    FinanceMenu(session, currentAdmitted.superAdmin)
                session.uri.path in listOf("/finance", "/finance/live") -> FinanceHome(session, currentAdmitted.sessionId)
                session.uri.path == "/finance/live/payroll/time" ||
                    (session.uri.path == EMPLOYEE && session.uri.getQueryParameter("tab") == "time") ->
                    FinanceTime(session)
                session.uri.path == EMPLOYEE && session.uri.getQueryParameter("tab") == "details" ->
                    FinancePayrollDetails(session)
                session.uri.path?.startsWith("$EMPLOYEE/payslips/") == true ||
                    (session.uri.path == EMPLOYEE && session.uri.getQueryParameter("tab") == "payslips") ->
                    FinancePayslips(session)
                else -> FinanceReceipts(session, currentAdmitted.sessionId)
            }
        }
    }
}

@Composable
internal fun FinanceScreen(
    session: PageSession, title: String, actions: PageActions, content: @Composable () -> Unit,
) {
    val leave = financeLeave()
    NessieScreen(surface = NessieScreenSurface.Grouped, topBar = {
        PageTopBar(title, leading = NessieBarLeading.Back { leave { session.emit("back") } })
    // A pull rebuilds what is on the page, so with something typed it asks first, as leaving does.
    }, onRefresh = { if (actions.busy == null) leave { actions.refresh() } }) {
        val files = LocalFinanceFiles.current
        files.confirm?.let { retry ->
            NessieNotice(session.finance("cashReports.confirmPayrollDownload"))
            PayrollConfirmation(session, actions, { session.active() && files.confirm === retry }, retry)
            NessieButton(session.finance("cancel"), { files.confirm = null; files.problem = null },
                enabled = actions.busy == null)
        }
        files.problem?.takeIf { files.confirm == null }?.let {
            NessieErrorState(session.finance(it), layout = NessieStateLayout.Inline)
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (files.confirm == null) {
            FinanceBusinessRow(session)
            content()
        }
    }
}

/** Requests have 30 seconds from dispatch. Renew at 25s, clearing the previous data on
 * refusal or expiry even if the replacement has not yet arrived. */
@Composable
internal fun <T : Any> FinanceRead(
    session: PageSession, actions: PageActions, load: suspend () -> T, retireOnRenewal: Boolean = false,
    failureKey: ((Exception) -> String)? = null,
    // A refusal offers the way to Team access, where the web offers it.
    accessDoorway: Boolean = false,
    content: @Composable (T, () -> Boolean) -> Unit,
) {
    key(actions.version) {
        var value by remember { mutableStateOf<T?>(null) }
        var expiry by remember { mutableLongStateOf(0L) }
        var failure by remember { mutableStateOf<String?>(null) }
        val current = { session.active() && SystemClock.elapsedRealtime() < expiry }
        LaunchedEffect(expiry) {
            val deadline = expiry
            delay((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0))
            if (expiry == deadline) value = null
        }
        LaunchedEffect(Unit) {
            while (session.active()) {
                if (retireOnRenewal) {
                    value = null
                    expiry = 0L
                }
                val start = SystemClock.elapsedRealtime()
                try {
                    val next = checkNotNull(withTimeoutOrNull(30_000L) { load() })
                    check(session.active() && SystemClock.elapsedRealtime() < start + 30_000L)
                    expiry = start + 30_000L
                    value = next
                    delay((start + 25_000L - SystemClock.elapsedRealtime()).coerceAtLeast(0))
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    value = null
                    if (error.accessLost) {
                        FinanceAdmissionLease.clear()
                    }
                    val denied = error is PageFailure && error.code == "HTTP_403"
                    // Too many invoices to total is its own answer: trying again cannot help.
                    failure = failureKey?.invoke(error) ?: "financeNativeSummary.state." + when {
                        error is RecordFinanceTooMany -> "tooMany"
                        denied -> "denied"
                        else -> "unavailable"
                    }
                    break
                }
            }
        }
        val data = value
        val error = failure
        when {
            error != null -> {
                NessieErrorState(session.finance(error), onRetry = actions::refresh)
                if (accessDoorway && error == "financeNativeSummary.state.denied") NessiePageMargin {
                    NessieButton(session.finance("access.title"), {
                        if (session.active()) session.open(session.settingsAddress("access"))
                    })
                }
            }
            data != null && current() -> content(data, current)
            else -> NessieSpinner(label = session.finance("cash.loading"))
        }
    }
}
