package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal enum class FamilyChatDialog { Rename, Add, Leave }

/**
 * A group chat's three controls, which anyone in it may use: rename it, add people (and, for a
 * parent, helpers), or leave it.
 */
@Composable
internal fun FamilyChatManage(
    session: PageSession,
    open: FamilyOpenChat,
    dialog: FamilyChatDialog?,
    close: () -> Unit,
    changed: () -> Unit,
) {
    val actions = rememberActions()
    val channelPath = "/api/v1/messaging/channels/${segment(open.chat.id)}"
    var draft by remember(dialog) { mutableStateOf(open.channel.text("topic").take(120)) }
    var people by remember(dialog) { mutableStateOf(emptySet<String>()) }
    var helpers by remember(dialog) { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(dialog) { if (dialog != null) actions.clearError() }
    val held = open.chat.people.map { it.id }.toSet()
    val addablePeople = familyChoosablePeople(open.users, open.viewer.userId).filter { it.id !in held }
    // A helper joins a room only by a parent's hand, and only one that can be in a room with others.
    val heldHelpers = open.chat.helpers.map { it.id }.toSet()
    val addableHelpers = if (!open.channel.optBoolean("viewerCanManageAgents")) emptyList()
        else familyChoosableHelpers(open.agents, open.viewer.parent).filter {
            !it.optBoolean("dmAddressable") && !it.optBoolean("systemManaged") && it.id !in heldHelpers
        }
    val failure = session.fam("chat.manage.failed")
    fun perform(after: () -> Unit, write: suspend () -> Unit) = actions.submit("manage", failure) {
        write()
        close()
        after()
    }

    NessieSheet(
        session.fam("chat.manage.renameTitle"), dialog == FamilyChatDialog.Rename, close,
        confirm = NessieSheetAction(
            session.fam("chat.manage.save"), enabled = draft.isNotBlank(), isLoading = actions.busy != null,
        ) { perform(changed) { session.exchange(channelPath, "PATCH", JSONObject().put("topic", draft.trim())) } },
    ) {
        NessieFormField(session.fam("chat.manage.nameLabel"), error = actions.error) {
            NessieTextField(draft, { draft = it }, session.familyChatName(open.chat), maxLength = 120)
        }
    }
    val nobody = addablePeople.isEmpty() && addableHelpers.isEmpty()
    NessieSheet(
        session.fam("chat.manage.addTitle"), dialog == FamilyChatDialog.Add, close, size = NessieSheetSize.Large,
        confirm = if (nobody) null else NessieSheetAction(
            session.fam("chat.manage.add"), enabled = people.isNotEmpty() || helpers.isNotEmpty(),
            isLoading = actions.busy != null,
        ) { perform(changed) { session.familyAddToChat(open.chat.id, people.toList(), helpers.toList()) } },
    ) {
        if (nobody) {
            NessieEmptyState(session.fam("chat.manage.nobodyToAdd"), icon = NessieIconName.Users)
        } else {
            FamilyChoiceList(
                session, addablePeople, addableHelpers, people, helpers, { people = it }, { helpers = it })
            actions.error?.let { FamilyRefusalLine(it) }
        }
    }
    NessieConfirm(
        dialog == FamilyChatDialog.Leave, session.fam("chat.manage.leaveTitle"),
        session.fam("chat.manage.leaveConfirm"), session.fam("chat.manage.cancel"),
        onConfirm = {
            perform({ session.emit("back") }) {
                session.exchange("$channelPath/members/${segment(open.viewer.userId)}", "DELETE")
            }
        },
        onDismiss = close,
        message = session.fam("chat.manage.leaveBody"),
    )
    // Leaving closes its question before the server answers, so a refusal is said on the page.
    if (dialog == null) actions.error?.let { FamilyRefusalLine(it) }
}
