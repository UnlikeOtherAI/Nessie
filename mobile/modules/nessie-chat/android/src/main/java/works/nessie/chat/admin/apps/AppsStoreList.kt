package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private const val APPS_FILTER_KEY = "filter"

/** The public store: search, the installed filter, a category, and the shelves. */
@Composable
internal fun AppsStoreList(
    session: AdminSession, query: String, onClearSearch: () -> Unit, onAddCustom: () -> Unit,
) {
    val context = LocalContext.current
    val kept = remember { context.getSharedPreferences("nessie.admin.apps", Context.MODE_PRIVATE) }
    var filter by remember { mutableStateOf(kept.getString(APPS_FILTER_KEY, null) ?: "all") }
    var category by remember { mutableStateOf("") }
    val select = { next: String ->
        filter = next
        kept.edit().putString(APPS_FILTER_KEY, next).apply()
    }
    val parts = buildList {
        if (query.isNotEmpty()) add("query=${adminQuery(query)}")
        if (category.isNotEmpty()) add("category=${adminQuery(category)}")
        if (filter == "installed") add("installed=true")
    }
    val path = "/api/v1/integrations/apps" + if (parts.isEmpty()) "" else "?" + parts.joinToString("&")
    AppsRead(session, path, { session.get(path) }, session.adminText("apps.catalogue.loadError")) { answer, _ ->
        AppsStack {
            AppsAction(
                session.adminText("apps.catalogue.addCustom"), variant = NessieButtonVariant.Primary,
                onClick = onAddCustom,
            )
            NessieChipStrip {
                NessieChip(
                    session.adminText("apps.catalogue.all"), isSelected = filter != "installed",
                    count = answer.optInt("totalCount"), onClick = { select("all") },
                )
                NessieChip(
                    session.adminText("apps.catalogue.installed"), isSelected = filter == "installed",
                    count = answer.optInt("installedCount"), onClick = { select("installed") },
                )
            }
            val categories = listOf(NessieOption("", session.adminText("apps.catalogue.allCategories"))) +
                answer.rows("categories").map {
                    NessieOption(
                        it.text("category"),
                        "${AppsCard.category(session, it.text("category"))} (${it.optInt("count")})",
                    )
                }
            NessiePageMargin {
                NessieSelect(
                    session.adminText("apps.catalogue.filterCategory"), category, { category = it }, categories,
                )
            }
            AppsStoreResults(
                session, answer, query, category, filter,
                onFilter = select, onClearSearch = onClearSearch,
            )
            AppsAction(session.adminText("apps.catalogue.addCustom"), onClick = onAddCustom)
        }
    }
}

private data class AppsShelfData(val category: String, val apps: List<JSONObject>, val total: Int)

private fun appsShelves(answer: JSONObject, category: String): List<AppsShelfData> {
    val apps = answer.rows("apps")
    return answer.rows("categories").mapNotNull { entry ->
        val name = entry.text("category")
        if (category.isNotEmpty() && name != category) return@mapNotNull null
        val members = apps.filter { it.text("primaryCategory") == name }
        if (members.isEmpty()) return@mapNotNull null
        AppsShelfData(name, members, maxOf(entry.optInt("count"), members.size))
    }
}

/** Why a result is in the list when its card does not show the words. */
private fun appsProvenance(session: AdminSession, app: JSONObject, query: String): String? {
    fun has(text: String) = text.lowercase().contains(query.lowercase())
    if (has(app.text("displayName")) || has(app.text("name"))) return null
    if (app.appsStrings("aliases").any(::has)) {
        return session.adminText("apps.catalogue.alsoKnownAs", "query" to query)
    }
    if (has(app.text("vendor"))) {
        if (app.opt("toolCount") !is Number) return null
        return session.adminText("apps.catalogue.matchesPublisher", "query" to query)
    }
    if (app.appsStrings("tags").any(::has)) return session.adminText("apps.catalogue.matchesTags", "query" to query)
    val categories = app.appsStrings("categories") + app.text("primaryCategory")
    if (categories.any { has(AppsCard.category(session, it)) } || has(app.text("shortDescription"))) return null
    return session.adminText("apps.catalogue.closeMatch", "query" to query)
}

@Composable
private fun AppsStoreResults(
    session: AdminSession, answer: JSONObject, query: String, category: String, filter: String,
    onFilter: (String) -> Unit, onClearSearch: () -> Unit,
) {
    val apps = answer.rows("apps")
    val connect = { app: JSONObject -> session.open(AppsCard.path(app) + "?connect=true") }
    val empty = @Composable { AppsStoreEmpty(session, answer, query, filter, onFilter, onClearSearch) }
    if (query.isNotEmpty()) {
        val matched = answer.rows("categories").sumOf { it.optInt("count") }
        if (apps.isEmpty()) {
            empty()
        } else {
            NessieSectionHeader(session.adminPlural("apps.catalogue.searchResults", matched, "query" to query))
            NessieSection(
                footer = if (apps.size < matched) {
                    session.adminText("apps.catalogue.truncation", "shown" to apps.size)
                } else {
                    null
                },
            ) {
                apps.forEach { app ->
                    key(app.id) {
                        AppsCardRow(session, app, appsProvenance(session, app, query)) { connect(app) }
                    }
                }
            }
        }
        return
    }
    val featured = if (category.isEmpty() && filter != "installed") answer.rows("featured") else emptyList()
    if (featured.isNotEmpty()) {
        NessieSection(title = session.adminText("apps.app.featured")) {
            featured.forEach { app -> key(app.id) { AppsCardRow(session, app) { connect(app) } } }
        }
    }
    if (filter == "installed" && category.isEmpty()) {
        if (apps.isEmpty()) {
            empty()
        } else {
            AppsShelf(
                session, session.adminText("apps.catalogue.installed"), "", true, apps,
                answer.optInt("installedCount"),
            )
        }
        return
    }
    val shelves = appsShelves(answer, category)
    if (shelves.isEmpty()) {
        empty()
    } else {
        shelves.forEach { shelf ->
            key(shelf.category, filter) {
                AppsShelf(
                    session, AppsCard.category(session, shelf.category), shelf.category,
                    filter == "installed", shelf.apps, shelf.total,
                )
            }
        }
    }
}

@Composable
private fun AppsStoreEmpty(
    session: AdminSession, answer: JSONObject, query: String, filter: String,
    onFilter: (String) -> Unit, onClearSearch: () -> Unit,
) {
    val button: @Composable (String, () -> Unit) -> Unit = { title, onClick -> NessieButton(title, onClick) }
    when {
        answer.optInt("totalCount") == 0 ->
            NessieEmptyState(session.adminText("apps.catalogue.catalogueEmpty"))
        query.isNotEmpty() && filter == "installed" ->
            NessieEmptyState(session.adminText("apps.catalogue.noInstalledMatches", "query" to query)) {
                button(session.adminText("apps.catalogue.searchAll")) { onFilter("all") }
            }
        query.isNotEmpty() ->
            NessieEmptyState(session.adminText("apps.catalogue.noMatches", "query" to query)) {
                button(session.adminText("apps.catalogue.clearSearch"), onClearSearch)
            }
        filter == "installed" -> NessieEmptyState(session.adminText("apps.catalogue.noneInstalled")) {
            button(session.adminText("apps.catalogue.browseAll")) { onFilter("all") }
        }
        else -> NessieEmptyState(session.adminText("apps.catalogue.footerNudge"))
    }
}

/** One shelf: four cards until it is opened, then the rest a page at a time. */
@Composable
private fun AppsShelf(
    session: AdminSession, title: String, category: String, installed: Boolean, first: List<JSONObject>,
    total: Int,
) {
    var expanded by remember { mutableStateOf(false) }
    var more by remember(first) { mutableStateOf(emptyList<JSONObject>()) }
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val all = first + more
    fun load() {
        if (loading) return
        loading = true
        failed = false
        val parts = buildList {
            add("offset=${first.size + more.size}")
            if (category.isNotEmpty()) add("category=${adminQuery(category)}")
            if (installed) add("installed=true")
        }
        scope.launch {
            try {
                val answer = session.get("/api/v1/integrations/apps?" + parts.joinToString("&"))
                val known = (first + more).map { it.id }.toSet()
                more = more + answer.rows("apps").filter { it.id !in known }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                failed = true
            } finally {
                loading = false
            }
        }
    }
    AppsStack {
        NessieSection(title = "$title · $total") {
            (if (expanded) all else all.take(4)).forEach { app ->
                key(app.id) {
                    AppsCardRow(session, app) { session.open(AppsCard.path(app) + "?connect=true") }
                }
            }
        }
        if (failed) {
            NessieErrorState(
                session.adminText("apps.catalogue.loadShelfError", "category" to title),
                layout = NessieStateLayout.Inline, onRetry = ::load,
            )
        }
        if (total > minOf(4, all.size)) {
            AppsAction(
                if (expanded) session.adminText("apps.catalogue.showLess")
                else session.adminText("apps.catalogue.showAll", "count" to total),
            ) {
                expanded = !expanded
                if (expanded && all.size < total) load()
            }
        }
        if (expanded && all.size < total && !failed) {
            AppsAction(
                if (loading) session.adminText("apps.catalogue.loading")
                else session.adminText("apps.catalogue.loadMore", "count" to total - all.size),
                loading = loading, onClick = ::load,
            )
        }
    }
}
