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
    val area = path.removePrefix("$FINANCE_API/").takeWhile { it != '/' && it != '?' }
    if (business == null || area !in bookAreas || "entityId=" in path) return path
    return path + (if ('?' in path) "&" else "?") + "entityId=" + URLEncoder.encode(business, "UTF-8")
}

/** Pages of one business's books. The others belong to the person or the team, or choose their own business. */
internal fun financeBookPage(path: String, section: String?) = when {
    path == "/admin/finance" -> (section ?: "banks") in setOf("banks", "reporting", "labels", "ledger")
    path == "/finance/live/month-end" -> true
    else -> path.startsWith(CASH_ROOT) || path == LEDGER || path.startsWith("$LEDGER/")
}

/** The business whose books this page reads and writes: the one its address names, else the one last chosen.
 * Null is the team's default. */
internal fun PageRoute.financeBusiness(): String? =
    Uri.parse(address).getQueryParameter("entityId") ?: FinanceBusiness.chosen(this)

/** A business other than the default. The same command for two businesses is two operations. */
internal fun PageRoute.otherFinanceBusiness(): String? =
    financeBusiness()?.takeIf { it != FinanceBusiness.teamDefault(this) }

internal fun PageSession.booked(path: String) = financeBookPath(path, route.financeBusiness())

/** The business whose books are on the page, named only when the team has more than one. */
private val LocalFinanceBusinessName = compositionLocalOf<String?> { null }

/** Looks the team's businesses up beside a page of books, never before it, so the page can say whose books
 * it shows. A remembered business the person can no longer see gives way to the team's default. */
@Composable
internal fun FinanceBookScope(session: PageSession, admitted: Boolean, content: @Composable () -> Unit) {
    var name by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val shown = admitted && financeBookPage(session.uri.path.orEmpty(), session.uri.getQueryParameter("section"))
    LaunchedEffect(shown, attempt) {
        if (!shown) return@LaunchedEffect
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
        } else if (FinanceBusiness.gone(session.route, entities)) {
            attempt++
            return@LaunchedEffect
        }
        name = entities.rows.takeIf { it.size > 1 }?.firstOrNull { it.id == entities.id }?.text("name")
    }
    CompositionLocalProvider(LocalFinanceBusinessName provides name) { key(attempt) { content() } }
}

/** Says whose books the page shows. The choice itself is on the Finance home. */
@Composable
internal fun FinanceBusinessRow(session: PageSession) {
    val name = LocalFinanceBusinessName.current ?: return
    NessieSection { NessieValueRow(session.finance("entities.business"), name) }
}
