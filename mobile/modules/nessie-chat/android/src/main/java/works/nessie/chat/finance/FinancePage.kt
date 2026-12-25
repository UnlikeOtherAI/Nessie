package works.nessie.chat

import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import works.nessie.ui.*

internal const val FINANCE_API = "/api/v1/finance"
internal fun PageSession.finance(key: String, vararg args: Pair<String, Any?>) = copy.text("Finance", key, *args)

internal suspend fun PageSession.financeRead(path: String, body: JSONObject? = null): JSONObject {
    val data = page("$FINANCE_API/$path", body).getJSONObject("data")
    require(data.text("organizationId") == route.organization && data.text("teamId") == route.team)
    return data
}

/** How often the terms were accepted here. On a wide screen the menu beside the page waits for it as well. */
internal object FinanceTermsAcceptance {
    var count by mutableIntStateOf(0)
}

internal data class FinanceAdmission(val sessionId: String, val terms: JSONObject, val superAdmin: Boolean)

internal suspend fun PageSession.financeAdmission(): FinanceAdmission {
    val me = get("/api/auth/me")
    val context = me.getJSONObject("context")
    val sections = context.optJSONArray("allowedSections")
    if (me.obj("user").id != route.user || context.text("teamId") != route.team ||
        context.text("organizationId") != route.organization || context.text("teamInterface") == "family" ||
        (sections != null && (0 until sections.length()).none { sections.optString(it) == "finance" })
    ) throw PageFailure("HTTP_403")
    val language = if (copy.locale.language == "cs") "cs" else "en"
    val status = get("$FINANCE_API/terms/status?locale=$language")
    require(validFinanceTerms(status, language))
    return FinanceAdmission(me.obj("session").text("sessionId"), status, me.obj("user").optBoolean("superAdmin"))
}

@Composable
internal fun FinancePage(session: PageSession) {
    FinanceBusiness.attach(LocalContext.current.applicationContext)
    key(session.route.owner, session.route.address) {
        FinanceLeaveGuard(session) { FinanceFileHost(session) { AdmittedFinancePage(session) } }
    }
}

@Composable
private fun AdmittedFinancePage(session: PageSession) {
    val visibility = visibleReadKey()
    if (visibility == null) {
        NessieSpinner(label = session.finance("cash.loading"))
        return
    }
    key(session.route.owner, session.route.address, LocalGrantRevision.current, visibility) {
        val actions = rememberActions()
        val reading = actions.version + FinanceTermsAcceptance.count
        val read = readPageWithPolicy(session.route.owner, reading, true) { session.financeAdmission() }
        val admitted = read.value
        when {
            read.failed -> FinanceScreen(session, session.finance("title"), actions) {
                NessieErrorState(session.finance(if (read.denied) "financeNativeSummary.state.denied" else "terms.loadError"),
                    onRetry = actions::refresh)
            }
            admitted == null || read.loading -> NessieSpinner(label = session.finance("cash.loading"))
            // The page beside the menu asks for the terms. The menu follows once they are accepted, as on the web.
            !admitted.terms.getBoolean("accepted") && LocalPagePalette.current["sidebarPercent"] != null -> Unit
            !admitted.terms.getBoolean("accepted") -> FinanceTerms(session, admitted.terms.obj("document"), actions)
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
                session.uri.getQueryParameter("tab") == "drafts") -> FinanceDrafts(session, admitted.sessionId)
            session.uri.pathSegments.getOrNull(3) == "preparations" ||
                (session.uri.path == "/finance/live/invoices" && session.uri.getQueryParameter("tab") == "prepared") -> FinancePreparations(session, admitted.sessionId)
            session.uri.pathSegments.getOrNull(2) in setOf("invoices", "credits") -> FinanceDocuments(session, admitted.sessionId)
            session.uri.pathSegments.getOrNull(2) == "settlements" -> FinanceSettlements(session, admitted.sessionId)
            session.uri.path == "/finance/live/compliance" -> FinanceCompliance(session)
            session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "entities" -> FinanceBusinesses(session)
            session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "access" -> FinanceAccess(session)
            session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") in setOf("employers", "payroll") -> FinancePayrollSetup(session)
            session.uri.path == "/finance/live/issuer" ||
                (session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "issuer") -> FinanceIssuer(session, admitted.sessionId)
            session.uri.pathSegments.getOrNull(2) == "payroll" && session.uri.pathSegments.getOrNull(3) != "time" -> StaffPayroll(session)
            session.uri.path == CASH_ROOT + "operations" -> CashLookup(session)
            session.uri.path?.startsWith(CASH_ROOT) == true && session.uri.pathSegments.contains("edit") ->
                CashEditor(session)
            session.uri.path?.startsWith(CASH_ROOT) == true &&
                session.uri.getQueryParameter("tab") != "review" -> FinanceCashList(session)
            session.uri.path == "/finance" && LocalPagePalette.current["besideList"] != "true" ->
                FinanceMenu(session, admitted.superAdmin)
            session.uri.path in listOf("/finance", "/finance/live") -> FinanceHome(session, admitted.sessionId)
            session.uri.path == "/finance/live/payroll/time" ||
                (session.uri.path == EMPLOYEE && session.uri.getQueryParameter("tab") == "time") ->
                FinanceTime(session)
            session.uri.path == EMPLOYEE && session.uri.getQueryParameter("tab") == "details" ->
                FinancePayrollDetails(session)
            session.uri.path?.startsWith("$EMPLOYEE/payslips/") == true ||
                (session.uri.path == EMPLOYEE && session.uri.getQueryParameter("tab") == "payslips") ->
                FinancePayslips(session)
            else -> FinanceReceipts(session, admitted.sessionId)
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
        if (files.confirm == null) content()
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
