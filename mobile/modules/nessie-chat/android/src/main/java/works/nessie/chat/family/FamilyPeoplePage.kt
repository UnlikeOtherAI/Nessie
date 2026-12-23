package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** One of the family's invitations nobody has answered yet (`GET /api/v1/identity/team/invitations`). */
internal class FamilyInvitation(val record: JSONObject) {
    val id: String get() = record.text("inviteId")

    /** Who it will make: a child when it was sent with supervision, a parent when it asks for an admin. */
    val role: String
        get() = when {
            !record.isNull("supervision") -> "child"
            record.text("teamRole") in setOf("owner", "admin") -> "parent"
            else -> "grown-up"
        }
    val pending: Boolean get() = record.text("status").let { it.isEmpty() || it == "pending" }
}

internal fun PageSession.invitationName(invitation: FamilyInvitation): String =
    invitation.record.text("name").trim().ifEmpty { invitation.record.text("email") }
        .ifEmpty { fam("parents.people.someone") }

/** The invitations still waiting; none when the family's roster is not the provider's. */
internal suspend fun PageSession.familyInvitations(): List<FamilyInvitation> {
    val answer = familyOptional { page("/api/v1/identity/team/invitations?team=${segment(route.team)}") }
        ?: return emptyList()
    val rows = answer.optJSONArray("data")?.rows() ?: answer.obj("data").rows("items")
    return rows.map(::FamilyInvitation).filter { it.pending }
}

/** The plan includes this many grown-ups; each one more is a paid seat. */
internal const val FAMILY_SEATS_INCLUDED = 2

internal class FamilyHousehold(val people: FamilyPeople, val waiting: List<FamilyInvitation>) {
    /** Grown-ups in the family and invited: what a new invitation is counted against. */
    val grownUps: Int get() = people.adults.size + waiting.count { it.role != "child" }
}

internal suspend fun PageSession.familyHousehold(): FamilyHousehold = coroutineScope {
    val waiting = async { familyInvitations() }
    FamilyHousehold(familyPeople(), waiting.await())
}

/**
 * `/family/parents/people` — everyone in the family and the invitations waiting. A parent invites
 * a grown-up, adds a child, sends an invitation again or withdraws it, and removes somebody. The
 * roster and the invitations are the identity provider's own.
 */
@Composable
internal fun FamilyPeoplePage(session: PageSession) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    var inviting by remember { mutableStateOf<FamilyInviteKind?>(null) }
    var removing by remember { mutableStateOf<FamilyMember?>(null) }
    var managing by remember { mutableStateOf<FamilyInvitation?>(null) }
    var refusal by remember { mutableStateOf<String?>(null) }
    val read = readPage(session.route.owner, actions.version) { session.familyHousehold() }
    // Read again when the person comes back to this screen: what it shows may have changed.
    RefreshVisiblePage(session, read.loading) { actions.refresh() }
    val data = read.value
    val team = "?team=${segment(session.route.team)}"

    fun act(invitation: FamilyInvitation, action: String) {
        refusal = null
        scope.launch {
            val done = familyTry {
                session.page("/api/v1/identity/team/invitations/${segment(invitation.id)}/$action$team", JSONObject())
            }
            if (done) actions.refresh()
            else refusal = session.fam(
                if (action == "resend") "parents.people.resendFailed" else "parents.people.revokeFailed")
        }
    }

    /** Somebody the identity provider keeps is removed there; one known only here is switched off. */
    fun remove(member: FamilyMember) {
        refusal = null
        scope.launch {
            val done = when {
                member.uoaSub.isNotEmpty() -> familyTry {
                    session.exchange("/api/v1/identity/team/members/${segment(member.uoaSub)}$team", "DELETE")
                }
                member.userId.isNotEmpty() -> familyTry {
                    session.page("/api/v1/identity/users/${segment(member.userId)}/deactivate", JSONObject())
                }
                else -> false
            }
            if (done) actions.refresh() else refusal = session.fam("parents.people.removeFailed", "name" to member.name)
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = { NessieTopBar(session.fam("parents.people.title"), leading = familyLeading(session)) },
    ) {
        when {
            data == null && read.failed -> NessieErrorState(session.fam("parents.error"), onRetry = actions::refresh)
            data == null -> NessieSkeleton()
            else -> {
                val parents = data.people.members.filter { it.role == FamilyRole.Parent }
                FamilyStack {
                    NessieText(
                        session.fam("parents.people.subtitle"), role = NessieTextRole.Label,
                        color = NessieColorRole.InkMuted,
                    )
                    NessieButtonRow {
                        NessieButton(
                            session.fam("parents.people.inviteGrownUp"), { inviting = FamilyInviteKind.GrownUp },
                            icon = NessieIconName.PersonAdd, variant = NessieButtonVariant.Primary,
                        )
                        NessieButton(
                            session.fam("parents.people.addChild"), { inviting = FamilyInviteKind.Child },
                            icon = NessieIconName.Plus,
                        )
                    }
                }
                refusal?.let { FamilyRefusalLine(it) }
                FamilyPeopleGroup(session, "parent", parents, 0) { removing = it }
                FamilyPeopleGroup(
                    session, "grown-up", data.people.members.filter { it.role == FamilyRole.GrownUp }, parents.size,
                ) { removing = it }
                FamilyPeopleGroup(session, "child", data.people.children, 0) { removing = it }
                NessieSection(Modifier.testTag("family.people.waiting"), title = session.fam("parents.people.waiting")) {
                    if (data.waiting.isEmpty()) {
                        NessiePageMargin {
                            NessieText(session.fam("parents.people.noneWaiting"), color = NessieColorRole.InkMuted)
                        }
                    }
                    data.waiting.forEach { invitation ->
                        val sent = FamilyDay.instant(invitation.record.text("createdAt"))?.let {
                            session.fam("parents.people.sent", "date" to FamilyDay.dayAndMonth(it, session.copy.locale))
                        }
                        NessieListRow(
                            session.invitationName(invitation),
                            subtitle = familyDetails(session.fam("parents.people.invitedAs.${invitation.role}"), sent),
                            leading = NessieRowLeading.Icon(NessieIconName.Mail), accessory = NessieRowAccessory.Chevron,
                            onClick = { managing = invitation },
                        )
                    }
                }
                val joined = maxOf(0, data.people.adults.size - FAMILY_SEATS_INCLUDED)
                val later = maxOf(0, data.grownUps - FAMILY_SEATS_INCLUDED) - joined
                NessiePageMargin {
                    NessieText(
                        listOfNotNull(
                            session.fam("parents.people.plan"),
                            if (joined > 0) session.famCount("parents.people.extra", joined) else null,
                            if (later > 0) session.famCount("parents.people.extraLater", later) else null,
                        ).joinToString(" "),
                        role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                    )
                }
            }
        }
    }
    inviting?.let { kind ->
        FamilyInviteSheet(session, kind, seats = data?.grownUps ?: 0) { sent ->
            inviting = null
            if (sent) actions.refresh()
        }
    }
    val leaving = removing
    NessieConfirm(
        isPresented = leaving != null,
        title = session.fam("parents.people.removeTitle", "name" to leaving?.name.orEmpty()),
        confirmTitle = session.fam("parents.people.removeConfirm"),
        cancelTitle = session.fam("parents.invite.cancel"),
        onConfirm = {
            removing = null
            leaving?.let(::remove)
        },
        onDismiss = { removing = null },
        message = session.fam("parents.people.removeBody", "name" to leaving?.name.orEmpty()),
    )
    val managed = managing
    NessieActions(
        managed?.let(session::invitationName).orEmpty(), isPresented = managed != null, onClose = { managing = null },
        items = listOf(
            NessieMenuItem(session.fam("parents.people.resend"), NessieIconName.PaperPlane) {
                managing = null
                managed?.let { act(it, "resend") }
            },
            NessieMenuItem(session.fam("parents.people.revoke"), NessieIconName.Trash, destructive = true) {
                managing = null
                managed?.let { act(it, "revoke") }
            },
        ),
    )
}

/** One kind of person in the family. `before` is how many grown-ups the groups above already hold. */
@Composable
private fun FamilyPeopleGroup(
    session: PageSession, role: String, people: List<FamilyMember>, before: Int, remove: (FamilyMember) -> Unit,
) {
    NessieSection(Modifier.testTag("family.people.$role"), title = session.fam("parents.people.groups.$role")) {
        if (people.isEmpty()) {
            NessiePageMargin { NessieText(session.fam("parents.people.none.$role"), color = NessieColorRole.InkMuted) }
        }
        people.forEachIndexed { index, person ->
            key(person.id) {
                val leave: (@Composable () -> Unit)? = if (person.isSelf) null else ({
                    NessieIconButton(
                        NessieIconName.UserMinus,
                        familyDetails(session.fam("parents.people.remove"), person.name) ?: person.name,
                        { remove(person) }, size = NessieButtonSize.Compact,
                    )
                })
                NessieRowLayout(leading = { NessieAvatar(person.name) }, trailing = leave) {
                    NessieText(if (person.isSelf) session.fam("parents.people.you", "name" to person.name) else person.name)
                    NessieText(
                        if (person.role == FamilyRole.Child) session.memberAge(person) else person.email,
                        role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                    )
                    if (role == "grown-up" && index + before >= FAMILY_SEATS_INCLUDED) {
                        NessiePill(session.fam("parents.people.paidSeat"), tone = NessieTone.Info)
                    }
                }
            }
        }
    }
}

internal enum class FamilyInviteKind { GrownUp, Child }

private val familyEmailShape = Regex("""^[^@\s]+@[^@\s]+\.[^@\s]+$""")

/**
 * Invite a grown-up, or add a child. The invitation goes to the address typed; what it will cost,
 * and what a child's parents will be able to read, is said before it is sent. `seats` is how many
 * grown-ups are already in the family or invited; a new family's first grown-up is usually the
 * other parent, so the first steps open on Parent. `close` gets true when an invitation was sent.
 */
@Composable
internal fun FamilyInviteSheet(
    session: PageSession, kind: FamilyInviteKind, seats: Int, opensOnParent: Boolean = false, close: (Boolean) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var chosenParent by remember { mutableStateOf<Boolean?>(null) }
    var email by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var ageBand by remember { mutableStateOf<String?>(null) }
    var errors by remember { mutableStateOf(emptyMap<String, String>()) }
    var sending by remember { mutableStateOf(false) }
    val child = kind == FamilyInviteKind.Child
    val parent = chosenParent ?: opensOnParent

    fun send() {
        val address = email.trim()
        val who = name.trim()
        val found = buildMap {
            if (child && who.isEmpty()) put("name", session.fam("parents.child.nameRequired"))
            if (address.isEmpty()) put("email", session.fam("parents.invite.emailRequired"))
            else if (!familyEmailShape.matches(address)) put("email", session.fam("parents.invite.emailInvalid"))
        }
        errors = found
        if (found.isNotEmpty()) return
        val body = JSONObject().put("email", address)
        if (who.isNotEmpty()) body.put("name", who)
        if (child) body.put("supervision", JSONObject().put("ageBand", ageBand ?: JSONObject.NULL))
        else if (parent) body.put("teamRole", "admin")
        sending = true
        scope.launch {
            try {
                session.page("/api/v1/identity/team/invitations?team=${segment(session.route.team)}", body)
                close(true)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                val said = (failure as? PageFailure)?.detail?.text("message").orEmpty()
                errors = mapOf("form" to said.ifEmpty { session.fam("parents.error") })
            } finally {
                sending = false
            }
        }
    }

    NessieSheet(
        session.fam(if (child) "parents.child.title" else "parents.invite.title"),
        isPresented = true,
        onClose = { if (!sending) close(false) },
        confirm = NessieSheetAction(
            session.fam(
                when {
                    sending -> "parents.invite.sending"
                    child -> "parents.child.send"
                    else -> "parents.invite.send"
                }),
            enabled = !sending, isLoading = sending,
        ) { send() },
    ) {
        if (!child) {
            NessieSection(title = session.fam("parents.invite.who")) {
                NessieChoiceRow(
                    session.fam("parents.invite.roles.parent.label"), parent, { chosenParent = true },
                    detail = session.fam("parents.invite.roles.parent.hint"),
                )
                NessieChoiceRow(
                    session.fam("parents.invite.roles.grown-up.label"), !parent, { chosenParent = false },
                    detail = session.fam("parents.invite.roles.grown-up.hint"),
                )
            }
        }
        FamilyStack {
            if (child) {
                NessieFormField(session.fam("parents.child.name"), isRequired = true, error = errors["name"]) {
                    NessieTextField(name, { name = it }, "", hasError = errors["name"] != null)
                }
            }
            NessieFormField(
                session.fam("parents.invite.email"), isRequired = true,
                help = if (child) session.fam("parents.child.emailHint") else null, error = errors["email"],
            ) {
                NessieTextField(
                    email, { email = it }, "", icon = NessieIconName.Mail, hasError = errors["email"] != null,
                    keyboardOptions = KeyboardOptions(
                        capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
                        keyboardType = KeyboardType.Email),
                )
            }
            if (child) {
                NessieFormField(
                    session.fam("shell.supervision.ageBand"), help = session.fam("shell.supervision.ageBandHint"),
                ) {
                    NessieSelect(
                        session.fam("shell.supervision.ageBandNone"), ageBand, { ageBand = it },
                        familyAgeBandChoices.map { NessieOption(it, session.fam("shell.supervision.ageBands.$it")) },
                    )
                }
            } else {
                NessieFormField(session.fam("parents.invite.nameOptional")) {
                    NessieTextField(name, { name = it }, "")
                }
            }
            NessieText(
                if (child) {
                    session.fam("parents.child.notice", "name" to name.trim().ifEmpty { session.fam("parents.child.them") })
                } else {
                    session.fam(if (seats < FAMILY_SEATS_INCLUDED) "parents.seat.included" else "parents.seat.paid")
                },
                role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
        }
        errors["form"]?.let { FamilyRefusalLine(it) }
    }
}
