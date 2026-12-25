package works.nessie.chat

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject

/** The business this person last chose in this team, kept as the web keeps it, so that every Finance address
 * without an `entityId` opens it. It is all Finance keeps on the device. */
internal object FinanceBusiness {
    @Volatile private var store: SharedPreferences? = null
    fun attach(context: Context) { store = PersonStore.preferences(context, PersonPreferences.Menu) }
    private fun key(route: PageRoute) = PersonStore.key(route, "finance-entity/" + route.team)
    fun chosen(route: PageRoute): String? = store?.getString(key(route), null)
    fun choose(route: PageRoute, id: String) { store?.edit()?.putString(key(route), id)?.apply() }
}

internal data class FinanceEntities(
    val rows: List<JSONObject>, val id: String?, val invalid: Boolean, val visible: Boolean,
) {
    fun path(address: String) = if (id == null) address else
        address + (if ('?' in address) "&" else "?") + "entityId=" + id
}

internal fun PageSession.financeEntities(page: JSONObject?): FinanceEntities {
    val requested = uri.getQueryParameter("entityId")?.trim()
    val rows = page?.getJSONArray("entities")?.rows().orEmpty().filter { it.isNull("archivedAt") }
    require(rows.map { it.id }.toSet().size == rows.size && rows.all {
        it.text("organizationId") == route.organization && it.text("teamId") == route.team &&
            financeId(it.id) && it.text("slug").isNotEmpty()
    })
    val id = if (requested != null) rows.singleOrNull { it.id == requested || it.text("slug") == requested }?.id
        // A business the person can no longer see gives way to the team's default.
        else listOfNotNull(FinanceBusiness.chosen(route), page?.text("defaultEntityId"))
            .firstNotNullOfOrNull { wanted -> rows.firstOrNull { it.id == wanted }?.id } ?: rows.firstOrNull()?.id
    return FinanceEntities(rows, id, requested != null && id == null, page != null)
}

internal data class FinanceHomeData(
    val entities: FinanceEntities, val failed: Boolean, val settings: JSONObject?, val context: JSONObject?,
    val drafts: JSONObject?, val cash: JSONObject?, val overview: JSONObject?, val ledger: JSONObject?,
    val started: Boolean,
) {
    fun allows(resource: String, action: String = "view") = context?.rows("admittedActions")?.any {
        it.text("resourceType") == "finance_" + resource && it.text("action") == action
    } == true

    val canWrite get() = settings?.optBoolean("write") == true
    val canImport get() = settings?.optBoolean("reconcile") == true
    val canSetIssuer get() = allows("issuer", "admin")
    val first get() = !started && !failed && (canWrite || canImport || canSetIssuer)
    val own get() = settings == null && ledger == null && drafts == null && context?.rows("admittedActions").isNullOrEmpty()
    val ledgerId get() = context?.optJSONObject("ledger")?.id
    val balances get() = ledgerId != null && listOf("invoice", "credit", "settlement").all { allows(it) }
}

internal data class HomeSource(val data: JSONObject? = null, val failed: Boolean = false)

internal suspend fun PageSession.source(path: String, enabled: Boolean = true) =
    source(enabled) { financeRead(path) }

internal suspend fun source(enabled: Boolean, load: suspend () -> JSONObject): HomeSource {
    if (!enabled) return HomeSource()
    return try {
        HomeSource(load())
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        HomeSource(failed = error !is PageFailure || error.code != "HTTP_403")
    }
}

internal suspend fun PageSession.financeHome(includeReports: Boolean = true) = coroutineScope {
    val requestedEntity = uri.getQueryParameter("entityId")
    val defaultEntity = requestedEntity == null
    val entities = async { source("entities") }
    val preferences = async { source("cash?area=preferences&page=1&search=") }
    val ledger = async { source("general-ledger") }
    val capabilities = async { source("drafts/capabilities") }
    val home = async { source("cash/reports/home", includeReports) }
    val overview = async { source("cash/reports/overview", includeReports) }
    val defaultNative = async { source("native/context", defaultEntity) }
    val defaultInventory = async {
        source(includeReports && defaultEntity) { draftInventory("drafts?limit=1", 1) }
    }
    val list = entities.await()
    val selection = financeEntities(list.data)
    val valid = !selection.invalid && !list.failed
    val prefsSource = preferences.await()
    val prefs = prefsSource.data
    val accessSource = capabilities.await()
    val access = accessSource.data
    val nativeSource: HomeSource
    val inventorySource: HomeSource
    if (defaultEntity) {
        nativeSource = if (valid) defaultNative.await() else HomeSource()
        inventorySource = if (includeReports && valid && access != null) defaultInventory.await() else HomeSource()
    } else {
        val scopedNative = async { source(selection.path("native/context"), valid) }
        val scopedInventory = async {
            source(includeReports && valid && access != null) { draftInventory(selection.path("drafts?limit=1"), 1) }
        }
        nativeSource = scopedNative.await()
        inventorySource = scopedInventory.await()
    }
    val homeSource = if (includeReports && prefs != null) home.await() else HomeSource()
    val overviewSource = if (includeReports && prefs != null) overview.await() else HomeSource()
    val booksSource = ledger.await()
    val context = nativeSource.data
    val cash = homeSource.data
    val report = overviewSource.data
    val books = booksSource.data
    val drafts = inventorySource.data
    val inputs = listOf(list, prefsSource, booksSource, accessSource, nativeSource, homeSource, overviewSource, inventorySource)
    val failed = inputs.any { it.failed }
    if (prefs != null) require(prefs.text("area") == "preferences" && prefs.getInt("page") == 1)
    if (context != null) require(context.getInt("contractVersion") == 1 &&
        (selection.id == null || context.obj("entity").id == selection.id) &&
        (context.isNull("ledger") || financeId(context.obj("ledger").id)))
    if (cash != null) require(cash.get("started") is Boolean && cash.getInt("awaitingEntry") >= 0 &&
        cash.getInt("unmatchedLines") >= 0)
    if (report != null) require(report.optJSONArray("balances") != null && report.text("through").isNotEmpty())
    val started = cash?.optBoolean("started") == true || context?.optJSONObject("ledger") != null ||
        books?.optJSONObject("book") != null || !drafts?.rows("drafts").isNullOrEmpty()
    FinanceHomeData(selection, failed, prefs, context, access, cash, report, books, started)
}
