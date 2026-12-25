package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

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
    var rename by remember(route) { mutableStateOf(false) }
    var title by remember(route) { mutableStateOf("") }
    val canRename = record != null && !record.optBoolean("isGeneral") &&
        (record.text("startedByUserId") == session.route.user || channel.optBoolean("viewerCanManage"))
    NessieSheet(copy("Rename"), rename && canRename, { rename = false },
        confirm = NessieSheetAction(copy("Save"), enabled = title.isNotBlank(), isLoading = actions.busy != null) {
            actions.submit("rename", copy("Try again")) {
                session.exchange("/api/v1/agents/threads/${segment(route.thread)}", "PATCH",
                    JSONObject().put("title", title.trim()))
                rename = false
                actions.refresh()
            }
        }) {
        NessieFormField(copy("Title")) { NessieTextField(title, { title = it }, copy("Title")) }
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
        if (canRename) add(NessieMenuItem(copy("Rename"), NessieIconName.Pencil, onClick = {
            title = record?.text("title").orEmpty()
            rename = true
        }))
    }
}
