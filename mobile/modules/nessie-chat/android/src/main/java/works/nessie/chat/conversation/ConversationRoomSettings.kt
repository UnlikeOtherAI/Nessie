package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** The directory carries projected assistant presences. The room detail already has the viewer's mute. */
@Composable
internal fun readConversationDirectoryEntry(
    session: PageSession, route: ConversationRoute, actions: PageActions,
): Read<JSONObject> = readPageWithPolicy(route.channelApi, actions.version, clearOnAccessLoss = true) {
    session.page("/api/v1/messaging/channels?includeArchived=true").rows("data")
        .firstOrNull { it.id == route.channel } ?: throw PageFailure("CHANNEL_NOT_FOUND")
}

@Composable
internal fun ConversationAnnouncements(
    session: PageSession, channel: JSONObject, actions: PageActions, patch: (String, Any) -> Unit,
) {
    val copy = session.copy
    val locked = if (channel.optBoolean("viewerCanConfigureAnnouncements")) null else copy(
        "Only an organisation owner or admin, or an owner or admin of this channel’s team, can change these.",
    )
    NessieSection(title = copy("Announcements")) {
        listOf("Read-only for members" to "adminOnlyPosting",
            "Mandatory admin announcements" to "mandatoryAnnouncements").forEach { (title, field) ->
            NessieSwitchRow(copy(title), channel.optBoolean(field), { next ->
                if (locked == null && actions.busy == null) patch(field, next)
            }, lockedReason = locked, isBusy = actions.busy == field)
        }
    }
}

@Composable
internal fun ConversationNotifications(
    session: PageSession, route: ConversationRoute, channel: JSONObject, actions: PageActions,
    muted: Boolean, onSaved: (Boolean) -> Unit,
) {
    val copy = session.copy
    NessieSection(title = copy("Notifications")) {
        when {
            channel.optBoolean("mandatoryAnnouncements") -> NessieListRow(
                copy("Notifications always on"),
                subtitle = copy("Admin announcements create in-app alerts for the team, except guests and the author."),
            )
            !channel.optBoolean("viewerIsMember") -> NessieText(
                copy("Join this channel to choose its notifications."),
            )
            channel.text("dashboardId").isEmpty() && channel.text("systemChannelType") != "client_channel" -> {
                NessieSwitchRow(copy("Mute this conversation"), muted, { next ->
                    actions.submit("mute", copy("Try again")) {
                        val result = session.exchange(
                            "${route.channelApi}/notifications", "PATCH", JSONObject().put("muted", next),
                        )
                        onSaved(result.getJSONObject("data").getBoolean("muted"))
                        actions.refresh()
                    }
                }, isBusy = actions.busy == "mute")
            }
        }
    }
}
