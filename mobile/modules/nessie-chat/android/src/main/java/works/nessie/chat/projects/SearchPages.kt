package works.nessie.chat

import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** The order the web lists kinds in (`SEARCH_KINDS`). */
private val searchKinds = listOf(
    "ticket", "message", "document", "channel", "project", "person", "agent", "app", "memory",
    "mail_message", "mail_thread", "crm_record",
)

private const val SEARCH_MODE_KEY = "mode"

private data class SearchFound(
    val query: String = "",
    val mode: String = "",
    val hits: List<JSONObject> = emptyList(),
    val coverage: List<JSONObject> = emptyList(),
)

private data class SearchKindMore(
    val hits: List<JSONObject> = emptyList(),
    val next: String? = null,
    val opened: Boolean = false,
    val loading: Boolean = false,
    val failed: Boolean = false,
    val expired: Boolean = false,
)

private fun JSONObject.ref(): JSONObject = obj("card").obj("ref")

private suspend fun PageSession.search(query: String, mode: String, extra: String = ""): JSONObject {
    val wire = if (mode == "semantic") "hybrid" else "lexical"
    return projObj("/api/v1/messaging/search?query=${segment(query)}&mode=$wire$extra")
}

/** `/search` — one search across every kind, grouped, with what was not searched said plainly. */
@Composable
internal fun GlobalSearchNativePage(session: PageSession) {
    val context = LocalContext.current
    val preferences = remember { context.getSharedPreferences("nessie-search", Context.MODE_PRIVATE) }
    var query by remember { mutableStateOf(session.uri.getQueryParameter("query").orEmpty()) }
    var mode by remember {
        val asked = session.uri.getQueryParameter("mode") ?: preferences.getString(SEARCH_MODE_KEY, null)
        mutableStateOf(if (asked == "semantic") "semantic" else "fulltext")
    }
    var found by remember { mutableStateOf(SearchFound()) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val more = remember { mutableStateMapOf<String, SearchKindMore>() }
    val scope = rememberCoroutineScope()
    val term = query.trim().take(200)

    LaunchedEffect(term, mode, attempt) {
        more.clear()
        failed = false
        if (term.length < 2) {
            found = SearchFound()
            return@LaunchedEffect
        }
        delay(250)
        try {
            val response = session.search(term, mode)
            found = SearchFound(term, mode, response.rows("hits"), response.rows("coverage"))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            found = SearchFound()
            failed = true
        }
    }

    fun hits(kind: String) = found.hits.filter { it.ref().text("kind") == kind }

    fun loadMore(kind: String) {
        val state = more[kind] ?: SearchKindMore()
        if (state.loading) return
        val asked = found
        more[kind] = state.copy(loading = true, failed = false)
        scope.launch {
            val cursor = state.next?.let { "&cursor=${segment(it)}" }.orEmpty()
            val result = try {
                val response = session.search(asked.query, asked.mode, "&kinds=$kind&perKind=20$cursor")
                val known = (hits(kind) + state.hits).map { it.ref().text("id") }.toSet()
                state.copy(
                    hits = state.hits + response.rows("hits").filter { it.ref().text("id") !in known },
                    next = response.text("next").ifEmpty { null },
                    opened = true,
                )
            } catch (error: CancellationException) {
                throw error
            } catch (error: PageFailure) {
                val expired = error.detail?.text("code") == "SEARCH_CURSOR_INVALID"
                state.copy(expired = expired, failed = !expired)
            } catch (error: Exception) {
                state.copy(failed = true)
            }
            if (found === asked) more[kind] = result
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("search.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
    ) {
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.proj("search.placeholder"))
        }
        NessiePageMargin {
            NessieSegmentedControl(
                session.proj("search.modeLabel"),
                mode,
                {
                    mode = it
                    preferences.edit().putString(SEARCH_MODE_KEY, it).apply()
                },
                listOf(
                    NessieOption("fulltext", session.proj("search.fulltext")),
                    NessieOption("semantic", session.proj("search.semantic")),
                ),
            )
        }
        NessiePageMargin {
            val help = if (mode == "semantic") {
                "Hybrid search keeps full-text matches and adds meaning-based results where content has embeddings."
            } else {
                "Full text finds the words you entered, without meaning-based expansion."
            }
            NessieText(session.copy(help), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        }
        when {
            term.length < 2 -> NessieEmptyState(session.proj("search.enterQuery"), icon = NessieIconName.Search)
            failed -> NessieErrorState(session.proj("search.searchFailed"), onRetry = { attempt += 1 })
            found.query != term || found.mode != mode -> NessieSpinner(label = session.copy("Searching…"))
            else -> {
                SearchCoverage(session, found.coverage)
                if (found.hits.isEmpty()) {
                    NessieEmptyState(session.proj("search.noResults"), icon = NessieIconName.Search)
                }
                searchKinds.forEach { kind ->
                    val first = hits(kind)
                    if (first.isNotEmpty()) {
                        val label = session.proj("search.kinds.$kind")
                        val extra = more[kind]
                        NessieSectionHeader(label)
                        (first + extra?.hits.orEmpty()).forEach { SearchHitCard(session, it, found.query) }
                        NessiePageMargin {
                            val canLoadMore = if (extra?.opened == true) {
                                extra.next != null
                            } else {
                                found.coverage.any { it.text("kind") == kind && it.optBoolean("more") }
                            }
                            when {
                                extra?.expired == true -> {
                                    NessieNotice(
                                        session.copy("These more-results have expired."),
                                        tone = NessieTone.Warning,
                                    )
                                    NessieButton(session.copy("Start again"), onClick = { more.remove(kind) })
                                }
                                extra?.failed == true -> NessieErrorState(
                                    session.proj("search.searchFailed"),
                                    onRetry = { loadMore(kind) },
                                )
                                canLoadMore -> NessieButton(
                                    session.copy("More %@", label),
                                    onClick = { loadMore(kind) },
                                    isLoading = extra?.loading == true,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchCoverage(session: PageSession, coverage: List<JSONObject>) {
    coverage.forEach { entry ->
        val name = session.proj("search.kinds.${entry.text("kind")}")
        val line = when (entry.text("state")) {
            "partial" -> {
                val silent = entry.rows("sources").filter { it.text("state") != "searched" }.map { it.text("label") }
                val text = if (silent.isEmpty()) {
                    session.copy("Showing partial results from %@: some matches could not be checked.", name)
                } else {
                    session.copy(
                        "Showing partial results from %1\$@: %2\$@ did not answer.",
                        name,
                        silent.joinToString(", "),
                    )
                }
                text to NessieColorRole.WarningText
            }
            "timed_out" ->
                session.copy("%@ took too long to answer and was left out.", name) to NessieColorRole.WarningText
            "unavailable" -> session.copy("%@ could not be reached.", name) to NessieColorRole.WarningText
            "not_connected" -> session.copy("%@ is not connected yet.", name) to NessieColorRole.InkMuted
            "not_offered" -> if (entry.text("reason") == "section_disabled") {
                session.copy("%@ is not searched because its section is turned off for you.", name) to
                    NessieColorRole.InkMuted
            } else {
                null
            }
            else -> null
        }
        if (line != null) {
            NessiePageMargin { NessieText(line.first, role = NessieTextRole.Footnote, color = line.second) }
        }
    }
}

private fun searchIcon(kind: String) = when (kind) {
    "ticket" -> NessieIconName.SquareCheck
    "message" -> NessieIconName.Message
    "document" -> NessieIconName.FileText
    "channel" -> NessieIconName.Channel
    "project" -> NessieIconName.Folder
    "person" -> NessieIconName.Person
    "agent" -> NessieIconName.Bot
    "app" -> NessieIconName.Apps
    "memory" -> NessieIconName.Note
    "mail_message" -> NessieIconName.Mailboxes
    "mail_thread" -> NessieIconName.Mail
    "crm_record" -> NessieIconName.Contacts
    else -> NessieIconName.Search
}

/** Literal, case-insensitive marks on the typed words, as the web draws them. */
private fun highlighted(text: String, query: String): List<NessieRichRun> {
    val terms = query.split(' ', '\n', '\t').filter { it.length >= 2 }
    val runs = mutableListOf<NessieRichRun>()
    var from = 0
    while (from < text.length) {
        val match = terms
            .map { it to text.indexOf(it, from, ignoreCase = true) }
            .filter { it.second >= 0 }
            .minByOrNull { it.second } ?: break
        val (term, at) = match
        if (at > from) runs.add(NessieRichRun(text.substring(from, at)))
        runs.add(NessieRichRun(text.substring(at, at + term.length), bold = true))
        from = at + term.length
    }
    if (from < text.length) runs.add(NessieRichRun(text.substring(from)))
    return runs
}

/** One admitted card with the words that were typed set bold. */
@Composable
private fun SearchHitCard(session: PageSession, hit: JSONObject, query: String) {
    val card = hit.obj("card")
    val destination = card.text("destination")
    val title = card.text("title")
    val passage = hit.obj("passage").text("text")
    val context = card.text("context")
    val line = { text: String -> text.split(' ', '\n', '\t').filter(String::isNotEmpty).joinToString(" ").lowercase() }
    val open = if (destination.isEmpty()) Modifier else Modifier.clickable { session.open(destination) }
    NessiePageMargin {
        NessieCard(open) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                NessieIcon(searchIcon(hit.ref().text("kind")), size = NessieIconSize.Lg, color = NessieColorRole.Link)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
                    NessieRichText(highlighted(title, query), onLink = {})
                    // A lexical hit on a title often quotes the title back; that second line adds nothing.
                    if (passage.isNotEmpty() && line(passage) != line(title)) {
                        NessieRichText(highlighted(passage, query), onLink = {})
                    }
                    if (context.isNotEmpty()) {
                        NessieText(context, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
                    }
                }
            }
        }
    }
}
