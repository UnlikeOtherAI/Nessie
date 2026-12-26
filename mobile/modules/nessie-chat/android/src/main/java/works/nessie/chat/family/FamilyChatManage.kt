package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

internal enum class FamilyChatSheet { Rename, Add, Leave }

/**
 * What whoever manages a chat the family made can do to it: give it a name, add people and
 * helpers, and leave. Each is the room's own writer, so the server's rules decide.
 */
@Composable
internal fun FamilyChatManage(
    session: PageSession, chat: FamilyChat, users: List<JSONObject>, helpers: List<FamilyHelper>,
    sheet: FamilyChatSheet?, close: () -> Unit, changed: () -> Unit, left: () -> Unit, refused: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val channel = chat.channel
    val room = "/api/v1/messaging/channels/${segment(channel.id)}"
    var name by remember { mutableStateOf("") }
    var people by remember { mutableStateOf(emptySet<String>()) }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(sheet) {
        if (sheet == null) return@LaunchedEffect
        name = channel.text("topic")
        people = emptySet()
        chosen = emptySet()
        error = null
    }
    fun JSONObject.isIn() = channel.id in strings("channelIds")
    val peopleToAdd = users.filter { it.id != session.route.user && it.text("deactivatedAt").isEmpty() && !it.isIn() }
    // Helpers join only where this person may bind one.
    val helpersToAdd = if (channel.optBoolean("viewerCanManageAgents")) helpers.filter { !it.agent.isIn() } else emptyList()
    val failed = session.fam("chat.manage.failed")

    NessieSheet(
        session.fam("chat.manage.renameTitle"), sheet == FamilyChatSheet.Rename, { if (!busy) close() },
        confirm = NessieSheetAction(session.fam("chat.manage.save"), enabled = !busy, isLoading = busy) {
            busy = true
            scope.launch {
                val saved = familyTry {
                    session.exchange(room, "PATCH", JSONObject().put("topic", name.trim().take(120)))
                }
                busy = false
                if (saved) {
                    close()
                    changed()
                } else error = failed
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.fam("chat.manage.nameLabel"), error = error) {
                NessieTextField(name, { name = it }, session.fam("chat.new.namePlaceholder"), hasError = error != null,
                    maxLength = 120)
            }
        }
    }

    NessieSheet(
        session.fam("chat.manage.addTitle"), sheet == FamilyChatSheet.Add, { if (!busy) close() },
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            session.fam("chat.manage.add"), enabled = !busy && (people.isNotEmpty() || chosen.isNotEmpty()),
            isLoading = busy,
        ) {
            busy = true
            error = null
            scope.launch {
                // Everyone ticked is added one by one; whoever was refused stays ticked.
                people.toList().forEach { person ->
                    if (familyTry { session.post("$room/members", JSONObject().put("userId", person)) }) people = people - person
                }
                chosen.toList().forEach { helper ->
                    val path = "/api/v1/agents/${segment(helper)}/bindings"
                    if (familyTry { session.post(path, JSONObject().put("channelId", channel.id)) }) chosen = chosen - helper
                }
                busy = false
                changed()
                if (people.isEmpty() && chosen.isEmpty()) close() else error = failed
            }
        },
    ) {
        if (peopleToAdd.isEmpty() && helpersToAdd.isEmpty()) {
            NessieEmptyState(session.fam("chat.manage.nobodyToAdd"), icon = NessieIconName.Users)
        }
        if (peopleToAdd.isNotEmpty()) {
            NessieSection(title = session.fam("chat.new.who")) {
                peopleToAdd.forEach { person ->
                    key(person.id) {
                        NessieChoiceRow(
                            person.text("displayName"), person.id in people,
                            { people = if (person.id in people) people - person.id else people + person.id },
                            kind = NessieChoiceKind.Multiple,
                        )
                    }
                }
            }
        }
        if (helpersToAdd.isNotEmpty()) {
            NessieSection(title = session.fam("chat.new.helpers")) {
                helpersToAdd.forEach { helper ->
                    key(helper.id) {
                        NessieChoiceRow(
                            helper.name, helper.id in chosen,
                            { chosen = if (helper.id in chosen) chosen - helper.id else chosen + helper.id },
                            detail = session.helperJob(helper).ifEmpty { null }, kind = NessieChoiceKind.Multiple,
                        )
                    }
                }
            }
        }
        error?.let { FamilyRefusalLine(it) }
    }

    NessieConfirm(
        sheet == FamilyChatSheet.Leave, session.fam("chat.manage.leaveTitle"), session.fam("chat.manage.leaveConfirm"),
        session.fam("chat.manage.cancel"),
        onConfirm = {
            scope.launch {
                val gone = familyTry { session.exchange("$room/members/${segment(session.route.user)}", "DELETE") }
                close()
                if (gone) left() else refused(failed)
            }
        },
        onDismiss = close,
        message = session.fam("chat.manage.leaveBody"),
    )
}
