package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The conversations the person has muted, each with the one thing to do about it. */
@Composable
internal fun AdminNotificationsMuted(session: AdminSession, parentVersion: Int) {
    val actions = rememberActions()
    var unmuted by remember { mutableStateOf<String?>(null) }

    fun name(channel: JSONObject): String =
        if (channel.text("type") == "dm") channel.text("label") else "#" + channel.text("label")

    NessieSectionHeader(session.adminText("settings.notifications.mutedLabel"))
    AdminPersonalLoad(
        session, "admin-muted", actions.version + parentVersion,
        load = { adminPersonalList(session, "/api/v1/messaging/channels") },
        failure = session.adminText("settings.notifications.mutedLoadFailed"),
    ) { channels ->
        val muted = channels.filter { it.optBoolean("muted") }.sortedBy { it.text("label") }
        if (muted.isEmpty()) {
            AdminPersonalHint(session.adminText("settings.notifications.mutedEmpty"))
        } else {
            NessieSection {
                muted.forEach { channel ->
                    key(channel.id) {
                        val label = name(channel)
                        NessieListRow(
                            session.adminText("settings.notifications.unmuteLabel", "name" to label),
                            accessory = if (actions.busy == channel.id) NessieRowAccessory.Value(
                                session.adminText("settings.notifications.unmuting")) else null,
                            onClick = {
                                unmuted = null
                                actions.adminSave(
                                    session, channel.id,
                                    session.adminText("settings.notifications.unmuteFailed", "name" to label),
                                ) {
                                    session.patch(
                                        "/api/v1/messaging/channels/${segment(channel.id)}/notifications",
                                        JSONObject().put("muted", false))
                                    unmuted = label
                                }
                            })
                    }
                }
            }
        }
    }
    unmuted?.let {
        AdminPersonalHint(session.adminText("settings.notifications.unmutedSuccess", "name" to it))
    }
    AdminPersonalProblem(actions.error)
}
