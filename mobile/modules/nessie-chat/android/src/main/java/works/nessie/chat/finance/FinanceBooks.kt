package works.nessie.chat

import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject

internal suspend fun PageSession.draftInventory(path: String, limit: Int): JSONObject {
    val page = get("$FINANCE_API/$path")
    val rows = page.rows("drafts")
    fun selected(value: JSONObject) = value.text("organizationId") == route.organization && value.text("teamId") == route.team
    require(active() && page.getJSONArray("drafts").length() == rows.size && rows.size <= limit &&
        page.text("financialMeaning") == "draft_intent_only" && rows.map { it.id }.distinct().size == rows.size &&
        rows.all { selected(it) && selected(it.obj("billTo").obj("reference")) && financeId(it.id) && it.isNull("deletedAt") } &&
        ((page.isNull("nextAfterId") && page.text("coverage") == "exhausted") ||
            (page.text("coverage") == "page" && financeId(page.text("nextAfterId")))))
    return page
}

internal data class FinanceBooks(
    val entities: FinanceEntities, val context: JSONObject?, val drafts: JSONObject?, val failed: Boolean,
) {
    val ledger get() = context?.optJSONObject("ledger")?.id
    fun allows(kind: String, action: String = "view") = context?.rows("admittedActions")?.any {
        it.text("resourceType") == "finance_" + kind && it.text("action") == action
    } == true
    val canSummarize get() = ledger != null && listOf("invoice", "credit", "settlement").all { allows(it) }
}

internal suspend fun PageSession.financeBooks(): FinanceBooks = coroutineScope {
    val defaultEntity = uri.getQueryParameter("entityId") == null
    val used = route.financeBusiness()
    val chosen = if (defaultEntity) FinanceBusiness.chosen(route) else null
    val listTask = async { source("entities") }
    val draftsTask = async { source("drafts/capabilities") }
    val defaultNativeTask = async { source(entityPath("native/context", chosen), defaultEntity) }
    val list = listTask.await()
    require(!list.failed)
    val entities = financeEntities(list.data)
    require(!entities.invalid)
    if (defaultEntity) {
        FinanceBusiness.gone(route, entities)
        if (used != null && used != route.financeBusiness()) {
            coroutineContext.cancelChildren()
            return@coroutineScope financeBooks()
        }
    }
    val native = if (defaultEntity) defaultNativeTask.await() else source(entities.path("native/context"))
    val access = draftsTask.await()
    val context = native.data
    if (context != null) require(context.getInt("contractVersion") == 1 && context.optJSONArray("admittedActions") != null &&
        (entities.id == null || context.obj("entity").id == entities.id) &&
        (context.isNull("ledger") || financeId(context.obj("ledger").id)) &&
        context.text("effects") == "unavailable" && context.text("customerAvailability") == "not_asserted")
    if (access.data != null) require(access.data.getInt("contractVersion") == 1)
    FinanceBooks(entities, context, access.data, native.failed || access.failed)
}
