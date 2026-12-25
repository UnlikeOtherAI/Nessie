package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

/**
 * An empty chat with a helper: who it is, what it does, and three things to ask. A press sends the
 * line as the person's own message, so a child who does not know what to write gets going.
 */
@Composable
internal fun FamilyChatStarters(session: PageSession, open: FamilyOpenChat, key: String) {
    val actions = rememberActions()
    // One identifier per line, so a second press after a lost answer sends nothing twice.
    val identifiers = remember(open.thread) { mutableMapOf<String, String>() }
    val name = session.familyChatName(open.chat)
    Column(
        Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        NessieAvatar(
            name, image = familyHelperArt(key),
            icon = if (key == "nessie") NessieIconName.Sparkles else NessieIconName.Bot,
            size = NessieAvatarSize.Xxl, shape = NessieAvatarShape.Tile)
        NessiePageMargin { NessieText(name) }
        NessiePageMargin {
            NessieText(if (key == "nessie") session.fam("chat.nessieRole")
                else session.famHome("helpers.helper.$key.about"))
        }
        NessieText(session.fam("chat.starters.title"))
        for (slot in listOf("one", "two", "three")) {
            val line = session.fam("chat.starters.$key.$slot")
            NessiePageMargin {
                NessieButton(line, {
                    actions.submit("starter", session.fam("chat.manage.failed")) {
                        val body = JSONObject().put("content", line)
                            .put("clientMessageId", identifiers.getOrPut(line) { UUID.randomUUID().toString() })
                        session.post("/api/v1/messaging/threads/${segment(open.thread)}/messages", body)
                    }
                }, fullWidth = true, enabled = actions.busy == null)
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
    }
}
