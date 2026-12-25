package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/**
 * The rule a supervised member's conversation carries, shown to everyone in it, as the web's
 * `SupervisionNotice`. It is read from the server each time the conversation opens and never kept.
 * A family names its parents; every other team says that its admins can read. `supervised` is a
 * family's supervised member, who is still told when the rule cannot be read.
 */
@Composable
internal fun ChatSupervisionNotice(
    session: PageSession,
    channel: String,
    family: Boolean,
    supervised: Boolean = false,
) {
    var lines by remember(session.route.owner, channel) { mutableStateOf(emptyList<String>()) }
    LaunchedEffect(session.route.owner, channel) {
        lines = try {
            val rule = session.get("/api/v1/identity/channels/${segment(channel)}/supervision")
            buildList {
                if (rule.optBoolean("readableBySupervisors")) add(
                    if (family) session.parentsReadableLine()
                    else session.copy("Admins of this team can read this conversation."),
                )
                if (rule.optBoolean("guidanceForYou")) add(
                    if (family) session.famHome("shell.memberRules.notice")
                    else session.copy("This team’s admins wrote guidance that agents here follow when they work for you."),
                )
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // A supervised person is still told, when the rule itself could not be read.
            if (supervised) listOf(session.famHome("shell.supervision.noticeFallback")) else emptyList()
        }
    }
    lines.forEach { NessiePageMargin { NessieNotice(it, tone = NessieTone.Info) } }
}

/** Names the parents, or says "your parents" when they cannot be read. */
private suspend fun PageSession.parentsReadableLine(): String {
    val fallback = famHome("shell.supervision.noticeFallback")
    val users = familyOptional { projRows("/api/v1/identity/users") } ?: return fallback
    val names = users.filter {
        it.id != route.user && it.text("deactivatedAt").isEmpty() && it.text("role") in setOf("owner", "admin")
    }.map { it.text("displayName").ifEmpty { it.text("email") } }.filter { it.isNotEmpty() }.take(3)
    return if (names.isEmpty()) fallback
        else famHomeCount("shell.supervision.notice", names.size, "names" to famList(names))
}
