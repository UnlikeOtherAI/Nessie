package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private data class ProjectRoster(val members: List<JSONObject>, val users: List<JSONObject>, val mayInvite: Boolean)

/** Project settings › People: the roster, adding and removing, and inviting a guest to this project. */
@Composable
internal fun ProjectSettingsPeople(writer: ProjectWriter, canModify: Boolean, ssoManaged: Boolean) {
    val session = writer.session
    var search by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf<JSONObject?>(null) }
    var inviting by remember { mutableStateOf(false) }
    val read = readPage(writer.projectId to "people", writer.version) {
        val members = session.projRows("${writer.path}/members")
        val users = session.projRows("/api/v1/identity/users")
        // Who may invite is the sign-in provider's answer; a team it cannot say for offers no invitation.
        val mayInvite = try {
            session.projObj("/api/v1/identity/team/members").obj("permissions").optBoolean("addMember")
        } catch (refused: PageFailure) {
            false
        }
        ProjectRoster(members, users, mayInvite)
    }
    val roster = read.value
    if (roster == null) {
        if (read.failed) {
            NessieErrorState(session.proj("projectSettings.loadError"), onRetry = writer.actions::refresh)
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        }
        return
    }
    val editable = canModify && !ssoManaged
    val needle = search.trim()
    fun matches(person: JSONObject) = needle.isEmpty() ||
        listOf("displayName", "email").any { person.text(it).contains(needle, ignoreCase = true) }
    val inProject = roster.members.map { it.text("userId") }.toSet()
    val members = roster.members.filter(::matches)
    val others = roster.users.filter { it.id !in inProject && matches(it) }

    NessiePageMargin {
        NessieSearchField(
            search, { search = it }, placeholder = session.proj("projectSettings.searchPeoplePlaceholder"),
        )
    }
    if (ssoManaged) {
        NessiePageMargin {
            NessieNotice(session.proj("projectSettings.changeRefusal.membershipManaged"), tone = NessieTone.Info)
        }
    }
    NessieSection(title = session.projCount("projectSettings.peopleDescription", roster.members.size)) {
        members.forEach { member ->
            val name = member.text("displayName").ifEmpty { member.text("email") }
            NessieListRow(
                name,
                subtitle = member.text("email"),
                leading = NessieRowLeading.Avatar(name),
                accessory = if (member.optBoolean("guest")) {
                    NessieRowAccessory.Pill(session.proj("members.guests.tab"), NessieTone.Warning)
                } else {
                    null
                },
                onClick = if (editable) {
                    { removing = member }
                } else {
                    null
                },
            )
        }
        if (members.isEmpty()) {
            NessieEmptyState(session.proj("projectSettings.peopleNoMatches"), icon = NessieIconName.Contacts)
        }
    }
    if (editable && others.isNotEmpty()) {
        NessieSection(title = session.proj("projectSettings.addToThisProject")) {
            others.forEach { user ->
                NessieListRow(
                    user.directoryName,
                    subtitle = user.text("email"),
                    meta = session.proj("common.add"),
                    leading = NessieRowLeading.Avatar(user.directoryName),
                    onClick = {
                        writer.change(
                            "add-member", session.proj("projectSettings.changeRefusal.generic"),
                            session::projChangeRefusal,
                        ) { session.exchange("${writer.path}/members", "POST", JSONObject().put("userId", user.id)) }
                    },
                )
            }
        }
    }
    if (roster.mayInvite && canModify) {
        NessieSection(footer = session.proj("projectSettings.inviteGuestHelp")) {
            NessieListRow(
                session.proj("projectSettings.inviteGuest"),
                leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                onClick = { writer.actions.clearError(); inviting = true },
            )
        }
    }
    NessieSheet(
        session.proj("members.guests.invite"),
        isPresented = inviting,
        onClose = { inviting = false },
        size = NessieSheetSize.Large,
    ) {
        ProjectGuestInvite(writer) { inviting = false }
    }
    NessieConfirm(
        isPresented = removing != null,
        title = session.proj("membersDialog.remove"),
        message = removing?.text("displayName"),
        confirmTitle = session.proj("membersDialog.remove"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            val userId = removing?.text("userId").orEmpty()
            if (userId.isNotEmpty()) {
                writer.change(
                    "remove-member", session.proj("projectSettings.changeRefusal.generic"),
                    session::projChangeRefusal,
                ) { session.exchange("${writer.path}/members/${segment(userId)}", "DELETE") }
            }
        },
        onDismiss = { removing = null },
    )
}

/** A guest sees only the projects chosen here; this one is chosen already. */
@Composable
private fun ProjectGuestInvite(writer: ProjectWriter, close: () -> Unit) {
    val session = writer.session
    var email by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf(setOf(writer.projectId)) }
    var emailError by remember { mutableStateOf<String?>(null) }
    var projectsError by remember { mutableStateOf<String?>(null) }
    val shareable = readPage(writer.projectId to "shareable", writer.version) {
        session.projObj("/api/v1/identity/team/guests").rows("shareableProjects")
    }

    NessiePageMargin {
        NessieText(
            session.proj("members.guests.inviteHelp"),
            role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted,
        )
    }
    if (shareable.failed && shareable.value == null) {
        NessiePageMargin { NessieNotice(session.proj("members.guests.loadFailed"), tone = NessieTone.Danger) }
    }
    writer.actions.error?.let { said -> NessiePageMargin { NessieNotice(said, tone = NessieTone.Danger) } }
    NessiePageMargin {
        NessieFormField(session.proj("members.invite.email"), isRequired = true, error = emailError) {
            NessieTextField(
                email,
                { email = it; emailError = null },
                session.proj("members.invite.email"),
                hasError = emailError != null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            )
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("members.invite.nameOptional")) {
            NessieTextField(name, { name = it }, session.proj("members.invite.nameOptional"))
        }
    }
    NessieSection(title = session.proj("members.guests.projects"), footer = projectsError) {
        shareable.value.orEmpty().forEach { project ->
            NessieSwitchRow(
                project.text("name"),
                value = project.id in chosen,
                onChange = { on ->
                    chosen = if (on) chosen + project.id else chosen - project.id
                    projectsError = null
                },
            )
        }
    }
    NessiePageMargin {
        NessieText(
            session.proj("members.guests.seat"),
            role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted,
        )
    }
    NessiePageMargin {
        NessieButton(
            session.proj("members.invite.send"),
            onClick = {
                val address = email.trim()
                emailError = when {
                    address.isEmpty() -> session.proj("members.invite.emailRequired")
                    '@' !in address -> session.proj("members.invite.emailInvalid")
                    else -> null
                }
                projectsError = if (chosen.isEmpty()) session.proj("members.guests.projectsRequired") else null
                if (emailError == null && projectsError == null) {
                    val body = JSONObject().put("email", address).put("projectIds", JSONArray(chosen.sorted()))
                    if (name.isNotBlank()) body.put("name", name.trim())
                    // The server's sentence says why: a taken address, a full seat count, a payment that is due.
                    writer.change(
                        "invite", session.proj("members.invite.teamFailure"),
                        { error -> (error as? PageFailure)?.detail?.text("message")?.ifEmpty { null } },
                    ) {
                        session.exchange("/api/v1/identity/team/guest-invitations", "POST", body)
                        close()
                    }
                }
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = writer.actions.busy == "invite",
        )
    }
}
