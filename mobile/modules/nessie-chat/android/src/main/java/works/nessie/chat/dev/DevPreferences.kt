package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

import androidx.compose.ui.platform.LocalContext
import java.util.UUID
import kotlinx.coroutines.delay
import org.json.JSONArray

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
    val preferences = remember { context.getSharedPreferences("dev-ci", 0) }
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
        val matches = if (query.length >= 2) readPage(query, actions.version) {
            delay(350)
            session.post("$root/repositories", cardJson("query" to query))
        } else null
        if (matches?.failed == true) NessieNotice(session.dev("ciPage.searchError"))
        (repositories + matches?.value?.cardStrings("repositories").orEmpty()).distinct().forEach { name ->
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
            if (data.optBoolean("incomplete")) NessieNotice(session.dev("ciPage.incomplete"))
            else if (data.rows("pullRequests").isEmpty()) NessieNotice(session.dev("ciPage.clear"))
            data.rows("pullRequests").forEach { row ->
                if (row.text("url").startsWith("https://github.com/")) {
                    CardLink(session, devDetails(row.text("repository"), row.text("title")), row.text("url"))
                }
            }
        }
    }
}

@Composable
internal fun DevModels(session: PageSession) {
    val actions = rememberActions()
    val path = "$DEV_API/model-preferences"
    val read = devRead(session, path, actions)
    var draft by remember { mutableStateOf<JSONObject?>(null) }
    var reset by remember { mutableStateOf(false) }
    DevScreen(session, session.dev("modelPreferences.title"), actions) {
        DevReadResult(session, read, actions, "modelPreferences.loadError") { data ->
            val current = draft ?: data
            val rows = current.rows("rows")
            val editable = data.optBoolean("canEdit") && !read.failed && actions.busy == null
            fun change(next: List<JSONObject>) {
                draft = cardJson("revision" to current.optInt("revision"), "rows" to JSONArray(next))
            }
            fun save(defaults: Boolean) {
                val body = cardJson("expectedRevision" to current.optInt("revision"))
                if (defaults) body.put("resetToDefaults", cardJson("removeCustomRows" to false))
                else body.put("rows", JSONArray(rows))
                actions.submit("save", session.dev("modelPreferences.loadError")) {
                    session.exchange(path, "PUT", body)
                    draft = null
                    reset = false
                    actions.refresh()
                }
            }
            rows.forEachIndexed { index, row -> key(row.id) {
                NessieCard {
                    val type = if (row.isNull("workTypeKey")) row.text("workTypeCustom")
                        else session.devWord("modelPreferences.workTypes", row.text("workTypeKey"))
                    if (editable) {
                        DevModelFields(session, row, type, data.rows("availableModels")) { updated ->
                            change(rows.toMutableList().apply { set(index, updated) })
                        }
                        if (index > 0) NessieButton(session.dev("modelPreferences.reorder.up", "index" to index + 1),
                            onClick = { change(rows.toMutableList().apply { add(index - 1, removeAt(index)) }) })
                        NessieButton(session.dev("modelPreferences.actions.delete"), onClick = {
                            change(rows.filterNot { it.id == row.id })
                        })
                    } else NessieListRow(row.text("modelSlug"), subtitle = devDetails(type, row.text("notes")), meta = row.text("effort"))
                }
            } }
            if (editable) {
                NessieButton(session.dev("modelPreferences.actions.addRow"), onClick = {
                    change(rows + cardJson("id" to UUID.randomUUID().toString(), "modelSlug" to "",
                        "workTypeCustom" to "", "workTypeKey" to JSONObject.NULL, "presetKey" to JSONObject.NULL,
                        "presetVersion" to JSONObject.NULL, "notes" to "", "editedFromDefault" to false,
                        "effort" to JSONObject.NULL, "maxEffort" to JSONObject.NULL))
                })
                if (draft != null) {
                    NessieButton(session.dev("common.save"), onClick = { save(false) })
                    NessieButton(session.dev("common.cancel"), onClick = { draft = null })
                }
                if (!reset) NessieButton(session.dev("modelPreferences.actions.resetDefaults"), onClick = { reset = true })
                else NessieCard {
                    NessieNotice(session.dev("modelPreferences.actions.resetDefaults"))
                    NessieButton(session.dev("common.save"), onClick = { save(true) })
                    NessieButton(session.dev("common.cancel"), onClick = { reset = false })
                }
            }
            if (draft == null) NessieSection(title = session.dev("modelPreferences.preview.title")) {
                CardText(data.obj("compiled").text("prompt"))
            }
        }
    }
}

@Composable
private fun DevModelFields(session: PageSession, row: JSONObject, type: String, models: List<JSONObject>, change: (JSONObject) -> Unit) {
    val slug = row.text("modelSlug")
    val efforts = models.find { it.text("slug") == slug }?.cardStrings("efforts").orEmpty()
    fun set(name: String, value: String) {
        val next = JSONObject(row.toString())
        if (name == "workTypeCustom") next.put("workTypeKey", JSONObject.NULL)
        if (name == "modelSlug") next.put("effort", JSONObject.NULL).put("maxEffort", JSONObject.NULL)
        if (!row.isNull("presetKey")) next.put("editedFromDefault", true)
        if (value.isEmpty() && name in setOf("effort", "maxEffort")) next.put(name, JSONObject.NULL)
        else next.put(name, value)
        change(next)
    }
    DevChoice(session.dev("modelPreferences.columns.model"), slug,
        (models.map { it.text("slug") } + slug).distinct().map { it to it.ifBlank { session.dev("newSession.chooseModel") } },
        true) { set("modelSlug", it) }
    NessieTextField(type, { set("workTypeCustom", it) }, session.dev("modelPreferences.columns.workType"))
    NessieTextField(row.text("notes"), { set("notes", it) }, session.dev("modelPreferences.columns.notes"))
    if (efforts.isNotEmpty()) listOf("effort", "maxEffort").forEach { key ->
        val label = if (key == "effort") "modelPreferences.columns.effort" else "modelPreferences.effort.upTo"
        DevChoice(session.dev(label), row.text(key), listOf("" to session.dev("modelPreferences.effort.modelDefault")) +
            efforts.map { it to it }, true) { set(key, it) }
    }
}
