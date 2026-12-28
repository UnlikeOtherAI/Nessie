package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** RenameThreadBodySchema trims before counting UTF-16 units. */
internal const val CONVERSATION_TITLE_LIMIT = 80
internal fun conversationRename(input: String, opened: String, current: String): String? =
    input.trim().takeIf {
        it.length in 1..CONVERSATION_TITLE_LIMIT && it != opened.trim() && it != current.trim()
    }

@Composable
internal fun conversationHeaderActions(
    session: PageSession, route: ConversationRoute, channel: JSONObject?, agent: JSONObject?, record: JSONObject?,
    viewer: JSONObject?, actions: PageActions,
): List<NessieMenuItem> {
    val copy = session.copy
    val favorites = readPage(session.route.owner, actions.version) {
        session.page("/api/v1/messaging/favorites").rows("data")
    }
    if (channel == null) return emptyList()
    val person = channel.text("dmUserId")
    val direct = channel.text("type") == "dm" && !channel.optBoolean("isGroupDm")
    val type = when {
        direct && person.isNotEmpty() && channel.text("systemChannelType").isEmpty() -> "user"
        direct && agent != null -> "agent"
        else -> "channel"
    }
    val target = when (type) {
        "user" -> person
        "agent" -> agent?.id.orEmpty()
        else -> route.channel
    }
    val preferences = viewer?.obj("user")?.obj("preferences")?.rows("starred").orEmpty()
    val matches: (JSONObject) -> Boolean = {
        (it.text("type") == type && it.id == target) || it.id == route.channel
    }
    val starred = preferences.any(matches) ||
        favorites.value.orEmpty().any { it.text("targetType") == type && it.text("targetId") == target }
    var rename by remember(route) { mutableStateOf<String?>(null) }
    val current = record?.let { conversationTitle(copy, it) }.orEmpty()
    val canRename = record != null && !record.optBoolean("isGeneral") &&
        (record.text("startedByUserId") == session.route.user || channel.optBoolean("viewerCanManage"))
    rename?.let { opened ->
        val editor = rememberActions()
        var title by remember(route) { mutableStateOf(opened) }
        val saving = editor.busy != null
        val submitted = conversationRename(title, opened, current)
        val error = if (title.trim().length > CONVERSATION_TITLE_LIMIT) {
            copy("Use 80 characters or fewer.")
        } else editor.error
        NessieSheet(copy("Rename"), canRename, { rename = null },
            confirm = NessieSheetAction(copy("Save"), enabled = submitted != null, isLoading = saving) {
                if (submitted != null) editor.submit("rename", copy("Try again")) {
                    session.exchange("/api/v1/agents/threads/${segment(route.thread)}", "PATCH",
                        JSONObject().put("title", submitted))
                    rename = null
                    actions.refresh()
                }
            }) {
            NessieFormField(copy("Title"), error = error) {
                NessieTextField(title, { title = it; editor.clearError() }, copy("Title"),
                    enabled = !saving, hasError = error != null)
            }
        }
    }
    return buildList {
        if (type == "agent") add(NessieMenuItem(copy("Open agent page"), onClick = {
            session.open("/admin/agents/${segment(target)}")
        }))
        if (!channel.optBoolean("viewerIsMember", true) && channel.text("visibility") == "public") {
            add(NessieMenuItem(copy("conversation.joinChannel"), enabled = actions.busy == null, onClick = {
                actions.submit("join", copy("Try again")) {
                    session.post("${route.channelApi}/join", JSONObject())
                    actions.refresh()
                }
            }))
        }
        if (target.isNotEmpty()) add(NessieMenuItem(copy(if (starred) "Remove from Starred" else "Add to Starred"),
            enabled = actions.busy == null, onClick = {
                actions.submit("favorite", copy("Try again")) {
                    if (starred && preferences.any(matches)) {
                        val remaining = preferences.filterNot(matches).map {
                            JSONObject().put("type", it.text("type")).put("id", it.id)
                        }
                        session.exchange("/api/auth/me/preferences", "PATCH", JSONObject().put("starred", JSONArray(remaining)))
                    }
                    session.exchange("/api/v1/messaging/favorites/$type/${segment(target)}",
                        if (starred) "DELETE" else "PUT", if (starred) null else JSONObject())
                    actions.refresh()
                }
            }))
        if (canRename) add(NessieMenuItem(copy("Rename"), NessieIconName.Pencil, onClick = { rename = current }))
    }
}
