package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*
import java.net.URLEncoder

private val bookAreas = setOf("cash", "general-ledger", "bank-connections", "expense-review")

/** Names the business on a request for its books. Every business keeps its own, and a request that names none
 * is answered for the team's default one. Keep in step with `book-scope.ts` on the web. */
internal fun financeBookPath(path: String, business: String?): String {
    val local = path.removePrefix("$FINANCE_API/").takeWhile { it != '?' }
    if (business == null || !keptByBusiness(local) || "entityId=" in path) return path
    return addingBusiness(path, business)
}

// Payroll is listed route by route: time, imports, calculation, country facts and detail requests take no
// business, and several of them refuse a request that names one.
private fun keptByBusiness(route: String): Boolean {
    val parts = route.split('/')
    if (parts[0] != "payroll") return parts[0] in bookAreas
    if (parts.size < 3) return parts.size == 1 || parts[1] in setOf("access", "setup", "commands")
    return parts[1] in setOf("periods", "months", "payslips")
}

private fun addingBusiness(path: String, business: String) =
    path + (if ('?' in path) "&" else "?") + "entityId=" + URLEncoder.encode(business, "UTF-8")

private const val PAYROLL_PAGE = "/finance/live/payroll"

/** A payroll import takes no business and writes to the default one, so its page names none. */
internal fun financeTakesNoBusiness(path: String) = path.startsWith("$PAYROLL_PAGE/") && path.endsWith("/import")

/** Pages of one business's books. The others belong to the person or the team, or choose their own business. */
internal fun financeBookPage(path: String, section: String?) = when {
    path == "/admin/finance" ->
        (section ?: "banks") in setOf("banks", "reporting", "labels", "ledger", "employers", "payroll")
    path == "/finance/live/month-end" -> true
    path == PAYROLL_PAGE || path.startsWith("$PAYROLL_PAGE/") ->
        path != "$PAYROLL_PAGE/time" && !financeTakesNoBusiness(path)
    else -> path.startsWith(CASH_ROOT) || path == LEDGER || path.startsWith("$LEDGER/")
}

/** The business a page works on: the one its address names, else the one last chosen, else the team's
 * default. Null only while the team keeps no named businesses, or before its default has been read. */
internal fun currentFinanceBusiness(named: String?, chosen: String?, teamDefault: String?): String? =
    named ?: chosen ?: teamDefault?.takeIf { it.isNotEmpty() }

private val recordId = Regex("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}")

/** A link to one record names its business when the team keeps books for more than one, so it opens the same
 * books anywhere. Pass null when there is only one. */
internal fun financeRecordAddress(address: String, business: String?): String {
    if (business == null) return address
    val parts = address.substringBefore('?').split('/').filter { it.isNotEmpty() }
    // A CRM client, the compliance calendar and a person's own pages are not one business's records.
    val live = parts.size > 2 && parts[0] == "finance" && parts[1] == "live" &&
        parts[2] !in setOf("clients", "compliance", "me")
    val settings = parts.size > 1 && parts[0] == "admin" && parts[1] == "finance"
    val query = address.substringAfter('?', "").split('&').filter { it.isNotEmpty() }
        .map { it.substringBefore('=') to it.substringAfter('=', "") }
    if (!(live || settings) || query.any { it.first == "entityId" }) return address
    val record = parts.any(recordId::matches) ||
        query.any { it.first != "bankReturn" && recordId.matches(it.second) }
    return if (record) addingBusiness(address, business) else address
}

/** The business whose books this page reads and writes. A request or a retry names it, the team's default
 * included, so it stays with its books whichever business is the default by then. */
internal fun PageRoute.financeBusiness(): String? {
    val uri = Uri.parse(address)
    if (financeTakesNoBusiness(uri.path.orEmpty())) return null
    return currentFinanceBusiness(uri.getQueryParameter("entityId"), FinanceBusiness.chosen(this),
        FinanceBusiness.teamDefault(this))
}

internal fun PageSession.booked(path: String) = financeBookPath(path, route.financeBusiness())

/** The shown books are the default business's, the only ones a payroll import writes to. */
internal fun PageSession.defaultFinanceBooks(): Boolean {
    val business = route.financeBusiness()
    return business == null || business == FinanceBusiness.teamDefault(route)
}

/** This session, naming the business in every address it opens that points at one record. */
internal fun PageSession.namingFinanceRecords() = intercepting { address ->
    val business = route.financeBusiness().takeIf { FinanceBusiness.several(route) }
    val named = financeRecordAddress(address, business)
    if (named != address) emit("navigate", named)
    named != address
}

/** The business whose books are on the page, named only when the team has more than one. */
private val LocalFinanceBusinessName = compositionLocalOf<String?> { null }

/** The team's businesses by id, empty unless it has more than one. */
internal val LocalFinanceBusinessNames = compositionLocalOf { emptyMap<String, String>() }

/** A page showing a record that another business holds is named for that business, and later pages follow it.
 * An archived one is not named at all. */
@Composable
internal fun FinanceRecordBusiness(session: PageSession, holder: String, content: @Composable () -> Unit) {
    val listed = LocalFinanceBusinessNames.current[holder]
    LaunchedEffect(listed) { if (listed != null) FinanceBusiness.choose(session.route, holder) }
    val name = if (holder.isEmpty()) LocalFinanceBusinessName.current else listed
    CompositionLocalProvider(LocalFinanceBusinessName provides name, content = content)
}

/** Looks the team's businesses up beside a page of books, never before it, so the page can say whose books
 * it shows. A remembered business the person can no longer see gives way to the team's default. */
@Composable
internal fun FinanceBookScope(session: PageSession, admitted: Boolean, content: @Composable () -> Unit) {
    var name by remember { mutableStateOf<String?>(null) }
    var names by remember { mutableStateOf(emptyMap<String, String>()) }
    var attempt by remember { mutableIntStateOf(0) }
    val shown = admitted && financeBookPage(session.uri.path.orEmpty(), session.uri.getQueryParameter("section"))
    LaunchedEffect(shown, attempt) {
        if (!shown) return@LaunchedEffect
        // What the page reads with, before the list says which business is the default now.
        val used = session.route.financeBusiness()
        val entities = try {
            session.financeEntities(session.financeRead("entities"))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            return@LaunchedEffect
        }
        if (session.uri.getQueryParameter("entityId") != null) {
            // Links inside a page do not repeat the business, so the next page keeps the one opened here.
            entities.id?.let { FinanceBusiness.choose(session.route, it) }
        } else {
            FinanceBusiness.gone(session.route, entities)
            // The page read a business that is gone, or one that is no longer the default: read it again.
            if (used != null && used != session.route.financeBusiness()) {
                attempt++
                return@LaunchedEffect
            }
        }
        names = entities.rows.takeIf { it.size > 1 }?.associate { it.id to it.text("name") }.orEmpty()
        name = entities.id?.let { names[it] }
    }
    CompositionLocalProvider(LocalFinanceBusinessName provides name, LocalFinanceBusinessNames provides names) {
        key(attempt) { content() }
    }
}

/** Says whose books the page shows. The choice itself is on the Finance home. */
@Composable
internal fun FinanceBusinessRow(session: PageSession) {
    val name = LocalFinanceBusinessName.current ?: return
    NessieSection { NessieValueRow(session.finance("entities.business"), name) }
}
