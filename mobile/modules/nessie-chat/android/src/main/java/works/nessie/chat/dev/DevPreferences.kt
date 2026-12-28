package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun DevCI(session: PageSession) {
    val actions = rememberActions()
    val read = devRead(session, "$DEV_API/github-ci/connection", actions) { 30_000L }
    DevScreen(session, session.dev("dashboard.ci"), actions) {
        DevReadResult(session, read, actions, "ciPage.connectionError") { data ->
            val status = data.text("status")
            val scope = data.text("preferenceScope")
            if (status == "ready" && scope.isNotEmpty()) key(scope) { DevRepositories(session, actions, scope) }
            else NessieNotice(session.devWord("ciPage", if (status == "disconnected") "connectDescription" else status))
            CardLink(session, session.dev("ciPage.manageConnection"), data.text("appPath"))
        }
    }
}

@Composable
private fun DevRepositories(session: PageSession, actions: PageActions, scope: String) {
    val context = LocalContext.current
    val preferences = remember { PersonStore.preferences(context, PersonPreferences.DevReports) }
    val options = remember { runCatching { JSONObject(preferences.getString(scope, "{}") ?: "{}") }.getOrDefault(JSONObject()) }
    var repositories by remember { mutableStateOf(options.cardStrings("repositories")) }
    var sort by remember { mutableStateOf(options.text("sort").ifBlank { "newest" }) }
    var count by remember { mutableIntStateOf(options.optInt("perRepository", 3).coerceIn(1, 20)) }
    var query by remember { mutableStateOf("") }
    val root = "$DEV_API/github-ci"
    val selection = cardJson("sort" to sort, "perRepository" to count, "repositories" to JSONArray(repositories))
    LaunchedEffect(selection.toString()) { preferences.edit().putString(scope, selection.toString()).apply() }
    NessieSection(title = session.dev("ciPage.repositories")) {
        NessieTextField(query, { query = it }, session.dev("ciPage.searchPlaceholder"))
        NessieListRow(title = session.dev("ciPage.repositoryHint"), subtitleLines = 3)
        val term = query.trim()
        var searchAttempt by remember(term) { mutableIntStateOf(0) }
        val matches = if (term.length >= 2) readPage(scope to term, actions.version + searchAttempt) {
            delay(300)
            session.post("$root/repositories", cardJson("query" to term))
        } else null
        matches?.let { DevSearchState(session, it) { searchAttempt++ } }
        val choices = matches?.takeUnless { it.failed }?.value?.cardStrings("repositories").orEmpty()
        (repositories + choices).distinct().forEach { name ->
            val chosen = name in repositories
            NessieChoiceRow(name, isSelected = chosen, onClick = {
                if (chosen) repositories = repositories - name
                else if (repositories.size < 200) repositories = repositories + name
            })
        }
        DevChoice(session.dev("ciPage.sort"), sort, listOf("newest", "oldest", "repository").map {
            it to session.devWord("ciPage.sortBy", it)
        }, true) { sort = it }
        NessieStepper(session.dev("ciPage.perRepository"), count, { count = it }, min = 1, max = 20)
    }
    if (repositories.isEmpty()) NessieNotice(session.dev("ciPage.chooseDescription"))
    else {
        val path = "$root/pull-requests"
        val report = devSnapshotRead(session, "$path#$scope#$selection", actions.version) { session.post(path, selection) }
        DevReadResult(session, report, actions, "ciPage.loadError") { data ->
            val incomplete = data.optBoolean("incomplete")
            if (incomplete) NessieNotice(session.dev("ciPage.incomplete"))
            if (data.rows("pullRequests").isEmpty()) {
                NessieNotice(session.dev(if (incomplete) "ciPage.unconfirmed" else "ciPage.clear"))
            }
            data.rows("pullRequests").forEach { row ->
                if (row.text("url").startsWith("https://github.com/")) {
                    val browser = LocalUriHandler.current
                    NessieListRow(title = row.text("title"),
                        subtitle = row.text("repository") + " #" + row.optInt("number"),
                        meta = session.dev("ciPage.updated", "time" to session.recordSince(row.text("updatedAt"))),
                        onClick = { if (session.active()) runCatching { browser.openUri(row.text("url")) } })
                }
            }
            val checked = data.text("checkedAt")
            if (checked.isNotEmpty()) NessieListRow(
                title = session.dev("dashboard.ciChecked", "time" to session.recordSince(checked)))
        }
    }
}

@Composable
private fun DevSearchState(session: PageSession, read: Read<JSONObject>, retry: () -> Unit) {
    val found = read.value
    when {
        read.failed -> NessieErrorState(session.dev("ciPage.searchError"), onRetry = retry,
            layout = NessieStateLayout.Inline)
        found == null -> NessieSpinner(label = session.dev("ciPage.searching"))
        found.optBoolean("incomplete") -> NessieNotice(session.dev("ciPage.searchIncomplete")) {
            NessieButton(session.dev("monitor.retry"), variant = NessieButtonVariant.Secondary,
                enabled = !read.loading, onClick = retry)
        }
        found.cardStrings("repositories").isEmpty() -> NessieNotice(session.dev("ciPage.noRepositories"))
    }
}
