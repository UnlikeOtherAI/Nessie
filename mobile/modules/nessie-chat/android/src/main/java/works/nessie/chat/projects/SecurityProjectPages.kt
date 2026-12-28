package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** A member whose identity is not verified sees that a project exists and why it is closed to them. */
@Composable
internal fun SecurityGate(session: PageSession, access: JSONObject, projectId: String) {
    val waiting = access.rows("waiting").firstOrNull { it.id == projectId }
    val name = waiting?.text("name") ?: session.deep("title")
    val identity = access.obj("identity")
    if (identity.text("state") == "checking") {
        NessieEmptyState(
            session.deep("gate.checking.title"), message = session.deep("gate.checking.text", "project" to name),
            icon = NessieIconName.ShieldAlert,
        )
        return
    }
    val added = waiting?.let {
        session.deep("gate.added", "name" to it.text("addedBy"), "date" to session.copy.date(it.text("addedAt")))
    }
    val message = if (identity.text("state") == "refused") {
        session.deep(
            "gate.refused", "reason" to session.deep("steps.identity.refused.${identity.text("reason")}"),
        )
    } else {
        listOfNotNull(session.deep("gate.text"), added, session.deep("gate.how")).joinToString(" ")
    }
    NessieEmptyState(
        session.deep("gate.title", "project" to name), message = message, icon = NessieIconName.ShieldAlert,
    )
    NessiePageMargin {
        NessieButton(
            session.deep("title"), onClick = { session.open("/dev/deeptest") },
            variant = NessieButtonVariant.Primary, fullWidth = true,
        )
    }
}

/** Who may open the project: added by name, and removed while somebody else remains. */
@Composable
internal fun SecurityMembers(
    session: PageSession, path: String, members: List<JSONObject>, changed: () -> Unit,
) {
    val actions = rememberActions()
    var chosen by remember { mutableStateOf("") }
    val people = readPage("deep-members", actions.version) { session.projRows("/api/v1/identity/users") }

    fun send(id: String, work: suspend () -> Unit) {
        actions.submitRecovering(id, session.deepFailure(session.proj("common.forms.actionFailed"))) {
            work()
            changed()
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        NessiePageMargin { NessieNotice(session.deep("new.people.note")) }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        NessieSection {
            members.forEach { member ->
                val state = member.text("state")
                NessieRowLayout(
                    leading = { NessieAvatar(member.text("name"), size = NessieAvatarSize.Sm) },
                    trailing = {
                        if (members.size > 1) {
                            NessieButton(
                                session.proj("membersDialog.remove"),
                                onClick = {
                                    send("deep-remove") {
                                        session.exchange("$path/members/${segment(member.id)}", "DELETE")
                                    }
                                },
                                size = NessieButtonSize.Compact, enabled = actions.busy == null,
                            )
                        }
                    },
                ) {
                    NessieText(member.text("name"))
                    NessiePill(session.deep("access.people.state.$state"), tone = deepPersonTone(state))
                }
            }
        }
        val available = people.value.orEmpty().filter { person -> members.none { it.id == person.id } }
        if (people.failed) {
            NessieErrorState(session.proj("common.forms.actionFailed"), onRetry = actions::refresh)
        }
        if (available.isNotEmpty()) {
            NessiePageMargin {
                NessieFormField(session.deep("new.people.people")) {
                    NessieSelect(
                        session.deep("new.people.search"), value = chosen, onChange = { chosen = it },
                        options = listOf(NessieOption("", session.deep("new.people.search"))) +
                            available.map { NessieOption(it.id, it.text("displayName")) },
                    )
                }
            }
            NessiePageMargin {
                NessieButton(
                    session.proj("membersDialog.add"),
                    onClick = {
                        send("deep-add") {
                            session.exchange("$path/members", "POST", JSONObject().put("userId", chosen))
                            chosen = ""
                        }
                    },
                    variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy == "deep-add",
                    enabled = chosen.isNotEmpty(),
                )
            }
        }
    }
}
