package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import java.text.Collator
import java.util.Date

/**
 * The people, agents, boards and columns a version 2 step can name, each read when a step asks for it
 * (`useEntityFields`, `useWorkflowOrganize`).
 */
internal class AutoPlanEntities(private val session: AdminSession) {
    var agents by mutableStateOf(emptyList<AutoValue>())
        private set
    var people by mutableStateOf(emptyList<AutoValue>())
        private set
    var projects by mutableStateOf(emptyList<AutoValue>())
        private set
    var boards by mutableStateOf(emptyList<AutoValue>())
        private set
    var groups by mutableStateOf(emptyList<AutoValue>())
        private set

    /** Which project's boards are listed. A step keeps the board, never the project it was found through. */
    var project by mutableStateOf("")
    var board by mutableStateOf("")

    /** A list that does not come leaves the choice empty; the step keeps what it has. */
    private suspend fun read(path: String): AutoValue = try {
        session.autoRead(path)
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Exception) {
        AutoValue.NULL
    }

    /** What each kind of step lets a person choose from. */
    suspend fun load(wants: Set<String>) {
        if ("agents" in wants && agents.isEmpty()) agents = read("/api/v1/agents").items
        if ("people" in wants && people.isEmpty()) {
            people = read("/api/v1/identity/team/members")["items"].items.filter { it["userId"].text.isNotEmpty() }
        }
        if ("projects" in wants && projects.isEmpty()) projects = read("/api/v1/tasks/projects").items
        if ("groups" in wants && groups.isEmpty()) {
            groups = grouped(read("/api/v1/executors/dev/machines/t3-sessions").items)
        }
    }

    suspend fun loadBoards() {
        boards = emptyList()
        val asked = project
        if (asked.isEmpty()) return
        val found = read("/api/v1/tasks/projects/" + segment(asked) + "/boards").items
        if (asked == project) boards = found
    }

    /** The session groups of the reader's computers, each under the name used last. */
    private fun grouped(lists: List<AutoValue>): List<AutoValue> {
        val order = Collator.getInstance(session.page.copy.locale)
        return lists.filter { it["enabled"].yes && !it["serviceOnly"].yes }
            .flatMap { it["snapshot"]["rows"].items }
            .sortedByDescending { it["updatedAt"].text }
            .map { it["group"] }.filter { it.id.isNotEmpty() }.distinctBy { it.id }
            .sortedWith { one, two -> order.compare(one["name"].text, two["name"].text) }
    }
}

/** A choice among entities, with nothing chosen first. One that is saved and not listed stays named. */
internal fun AutoLines.entity(
    id: String, label: String, options: List<Pair<String, String>>, value: String, choose: (String) -> Unit,
) {
    val gone = value.isNotEmpty() && options.none { it.first == value }
    val kept = if (gone) listOf(value to adminText("workflows.editorV2.currentChoice")) else emptyList()
    select("entity-$id", label, value, listOf("" to label) + options + kept, choose = choose)
}

private val ACTIONS = listOf(
    "pin" to "pin", "unpin" to "unpin", "snooze" to "snooze", "unsnooze" to "wake", "settle" to "settle",
    "unsettle" to "unsettle", "archive" to "archive", "unarchive" to "restore")
private val GROUPING = listOf("group" to "group", "create_group" to "newGroup", "ungroup" to "clearGroup")

/** What a T3 session tool does to a session, and to which (`WorkflowOrganize.ts`). */
internal fun AutoLines.organizeFields(
    groups: List<AutoValue>, tool: String, args: AutoValue, patch: (AutoValue) -> Unit,
) {
    val modes = when (tool) {
        "dev_thread_group" -> GROUPING
        "dev_thread_organize" -> ACTIONS
        else -> return
    }
    val action = args["action"].text.takeIf { asked -> modes.any { it.first == asked } }.orEmpty()
    val retired = args["sessionId"].text.isNotEmpty() && args["retire"].yes
    val target = if (args["target"].text == "superseded" || retired) "superseded" else "current"
    select("organize-action", adminText("dev.t3Organize.action"), action, modes.map { (id, name) ->
        id to word(Auto.adminKey("dev.t3Organize." + name), id)
    }) { patch(autoObject("action" to it, "target" to target)) }
    if (action.isEmpty()) return
    select("organize-target", adminText("dev.t3Organize.targetSession"), target, listOf(
        "current" to adminText("dev.t3Organize.currentSession"),
        "superseded" to adminText("dev.t3Organize.supersededSessions"))) {
        patch(args.patched(mapOf("target" to it, "sessionId" to null, "retire" to null)))
    }
    when (action) {
        "snooze" -> snoozeFields(args, patch)
        "group" -> groupField(groups, args, target, patch)
        "create_group" -> field("group-name", adminText("dev.t3Organize.groupDialog.name"), args["name"].text,
            limit = 80) { patch(args.setting("name", it)) }
    }
}

private fun AutoLines.snoozeFields(args: AutoValue, patch: (AutoValue) -> Unit) {
    val until = args["snoozedUntil"]
    if (until.isText) {
        date("snooze", adminText("dev.t3Organize.snoozeDialog.when"), parseTime(until.text) ?: Date()) {
            patch(args.setting("snoozedUntil", wireTime(it)))
        }
    }
    wholeNumber("snoozeMinutes", adminText("dev.t3Organize.snoozeMinutes"), args["snoozeMinutes"]) {
        patch(args.patched(mapOf("snoozedUntil" to null, "snoozeMinutes" to it)))
    }
}

private fun AutoLines.groupField(
    groups: List<AutoValue>, args: AutoValue, target: String, patch: (AutoValue) -> Unit,
) {
    val saved = args["group"]
    val listed = if (saved.id.isEmpty() || groups.any { it.id == saved.id }) groups else groups + saved
    select("organize-group", adminText("dev.t3Organize.group"), saved.id,
        listOf("" to "—") + listed.map { it.id to it["name"].text }) { id ->
        patch(autoObject("action" to "group", "target" to target)
            .setting("group", listed.firstOrNull { it.id == id }))
    }
}
