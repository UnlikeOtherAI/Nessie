package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private data class StoreShelfQuery(val query: String, val category: String, val audience: String) {
    fun path(offset: Int): String {
        val parts = buildList {
            if (query.isNotEmpty()) add("query=" + adminQuery(query))
            if (category != "all") add("category=" + adminQuery(category))
            if (audience != "all") add("audience=" + adminQuery(audience))
            if (offset > 0) add("offset=" + offset)
        }
        return STORE_LISTINGS_API + if (parts.isEmpty()) "" else "?" + parts.joinToString("&")
    }
}

/** What stands behind a listing, from its audience alone. */
internal fun AdminSession.storeTrust(audience: String): String = when (audience) {
    "global" -> adminText("agentStore.trust.reviewed")
    "organization" -> adminText("agentStore.trust.organization")
    "team" -> adminText("agentStore.trust.team")
    else -> adminText("agentStore.trust.notListed")
}

/** The store's shelves: search, audience and category narrowing, one shelf per category the server counted. */
@Composable
internal fun StoreBrowse(session: AdminSession, install: (StoreInstallTarget) -> Unit) {
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("all") }
    var audience by remember { mutableStateOf("all") }
    var answer by remember { mutableStateOf<JSONObject?>(null) }
    var more by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var applied by remember { mutableStateOf("") }
    var failure by remember { mutableStateOf<String?>(null) }
    var shelfFailure by remember { mutableStateOf(false) }
    var loadingMore by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val asked = StoreShelfQuery(query, category, audience)

    LaunchedEffect(asked, attempt, LocalGrantRevision.current) {
        failure = null
        try {
            answer = session.get(asked.path(0))
            applied = asked.query
            more = emptyList()
            failure = null
            shelfFailure = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The previous result cannot stand in for a failed filter change.
            answer = null
            failure = session.adminText("agentStore.store.loadError")
        }
    }

    fun clearSearch() {
        search = ""
        query = ""
    }

    fun loadMore(offset: Int) {
        if (loadingMore) return
        loadingMore = true
        scope.launch {
            try {
                val rows = session.get(asked.path(offset)).rows("listings")
                if (asked == StoreShelfQuery(query, category, audience)) {
                    more = more + rows
                    shelfFailure = false
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (asked == StoreShelfQuery(query, category, audience)) shelfFailure = true
            } finally {
                loadingMore = false
            }
        }
    }

    fun categoryName(value: String) = session.adminText("agentStore.category." + value)

    fun audienceName(value: String): String {
        val name = when (value) {
            "global" -> session.adminText("agentStore.store.audienceGlobal")
            "organization" -> session.adminText("agentStore.store.audienceOrganization")
            "team" -> session.adminText("agentStore.store.audienceTeam")
            else -> session.adminText("agentStore.store.audienceAll")
        }
        val counts = answer?.optJSONObject("audienceCounts")
        return if (counts == null || counts.isNull(value)) name else name + " (" + counts.optInt(value) + ")"
    }

    StoreBlock {
        NessieSearchField(
            search, { search = it }, placeholder = session.adminText("agentStore.store.searchPlaceholder"),
            onSubmit = { query = search.trim().takeIf { it.length >= 2 }.orEmpty() },
        )
        if (search.isNotEmpty()) {
            NessieLink(session.adminText("agentStore.store.clearSearch"), { clearSearch() })
        }
    }
    NessieChipStrip {
        for (value in listOf("all", "global", "organization", "team")) key(value) {
            NessieChip(audienceName(value), isSelected = audience == value, onClick = { audience = value })
        }
    }
    val categories = answer?.rows("categories").orEmpty().filter { it.optInt("count") > 0 }
    val options = buildList {
        add(NessieOption("all", session.adminText("agentStore.store.allCategories")))
        for (row in categories) {
            val name = row.text("category")
            add(NessieOption(name, categoryName(name) + " (" + row.optInt("count") + ")"))
        }
        if (category != "all" && categories.none { it.text("category") == category }) {
            add(NessieOption(category, categoryName(category)))
        }
    }
    StoreBlock {
        NessieSelect(session.adminText("agentStore.store.categoryLabel"), category, { category = it }, options)
    }

    val data = answer
    val problem = failure
    if (data == null) {
        if (problem == null) NessieSpinner() else NessieErrorState(problem, onRetry = { attempt++ })
        return
    }

    val listings = data.rows("listings")
    val shelves = if (category == "all") categories else categories.filter { it.text("category") == category }
    val searching = applied.isNotEmpty()

    if (searching) {
        StoreRecruits(session, applied)
        if (listings.isNotEmpty()) {
            val total = categories.sumOf { it.optInt("count") }
            NessieSection(title = session.adminPlural("agentStore.store.results", total, "query" to applied)) {
                for (entry in listings) key(entry.id) { StoreListingCard(session, entry, install) }
            }
            if (listings.size < total) {
                StoreNote(session.adminText("agentStore.store.truncated", "shown" to listings.size))
            }
        }
    } else {
        for (shelf in shelves) key(shelf.text("category")) {
            val name = shelf.text("category")
            val total = shelf.optInt("count")
            val focused = category == name
            val rows = listings.filter { it.text("category") == name } + if (focused) more else emptyList()
            NessieSection(title = categoryName(name) + " (" + total + ")") {
                for (entry in rows) key(entry.id) { StoreListingCard(session, entry, install) }
            }
            StoreBlock {
                if (focused) {
                    if (shelfFailure) {
                        NessieNotice(
                            session.adminText("agentStore.store.loadShelfError", "category" to categoryName(name)),
                            tone = NessieTone.Danger,
                        )
                    }
                    if (total > rows.size) {
                        NessieButton(
                            session.adminText("agentStore.store.loadMore", "count" to total - rows.size),
                            { loadMore(rows.size) }, fullWidth = true, isLoading = loadingMore,
                        )
                    }
                    NessieLink(session.adminText("agentStore.store.showLess"), { category = "all" })
                } else if (total > rows.size) {
                    NessieLink(session.adminText("agentStore.store.showAll", "count" to total), { category = name })
                }
            }
        }
        StoreRecruits(session, "")
    }

    val empty = if (searching) listings.isEmpty() else shelves.isEmpty()
    if (empty) {
        val visible = data.obj("audienceCounts").optInt("all")
        val kind = when {
            visible == 0 -> "nothing"
            searching -> "query"
            category != "all" -> "category"
            audience == "all" -> "nothing"
            else -> audience
        }
        val title = when (kind) {
            "query" -> session.adminText("agentStore.store.emptyQuery", "query" to applied)
            "category" -> session.adminText("agentStore.store.emptyCategory")
            "global" -> session.adminText("agentStore.store.emptyGlobal")
            "organization" -> session.adminText("agentStore.store.emptyOrganization")
            "team" -> session.adminText("agentStore.store.emptyTeam")
            else -> session.adminText("agentStore.store.emptyNothing")
        }
        NessieEmptyState(title) {
            if (kind != "nothing") {
                NessieButton(session.adminText("agentStore.store.showEverything"), {
                    clearSearch()
                    category = "all"
                    audience = "all"
                })
            }
        }
    }
    if (!searching) StoreBuiltInAgents(session)
}

@Composable
private fun StoreListingCard(session: AdminSession, entry: JSONObject, install: (StoreInstallTarget) -> Unit) {
    val counts = entry.obj("counts")
    val knows = listOf("procedures", "examples", "lessons", "documents").mapNotNull { kind ->
        val count = counts.optInt(kind)
        if (count > 0) session.adminPlural("agentStore.card." + kind, count) else null
    }
    val installed = entry.opt("installedHere") == true
    val added = when {
        installed -> session.adminText("agentStore.card.inThisTeam")
        !entry.isNull("installCount") -> session.adminPlural("agentStore.card.addedBy", entry.optInt("installCount"))
        else -> ""
    }
    val detail = storeJoined(
        listOf(
            entry.text("role"), entry.text("summary"),
            if (knows.isEmpty()) session.adminText("agentStore.card.instructionsOnly") else storeJoined(knows),
            session.storeTrust(entry.text("audience")), added,
        ),
        "\n",
    )
    StorePortraitRow(
        entry.text("name"), entry.text("avatarUrl"), subtitle = detail, accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("/admin/agent-store/" + segment(entry.text("slug"))) },
    )
    if (!installed) {
        StoreBlock {
            NessieLink(
                session.adminText("agentStore.card.add"),
                { install(StoreInstallTarget(entry.text("slug"), entry.text("name"))) },
                icon = NessieIconName.Plus,
            )
        }
    }
}
