package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** `/family/parents/people` — everyone in the family, and the invitations waiting. */
@Composable
internal fun FamilyPeoplePage(session: PageSession) {
    val actions = rememberActions()
    val owner = session.route.owner
    var invite by remember { mutableStateOf<FamilyInviteKind?>(null) }
    var removing by remember { mutableStateOf<FamilyMember?>(null) }
    val roster = readPageWithPolicy("$owner:family-people", actions.version, clearOnAccessLoss = true) {
        session.familyRoster(invitations = true)
    }
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("parents.people.$key", *values)

    fun remove(member: FamilyMember) {
        val refused = word("removeFailed", "name" to member.name)
        actions.submitRecovering("family-remove", { session.familyRefusalText(it, refused) }) {
            if (member.subject.isNotEmpty()) {
                session.exchange(
                    "/api/v1/identity/team/members/${segment(member.subject)}?team=${segment(session.route.team)}",
                    "DELETE",
                )
            } else if (member.userId.isNotEmpty()) {
                // An install with no sign-in provider takes somebody out by switching them off.
                session.post("/api/v1/identity/users/${segment(member.userId)}/deactivate", JSONObject())
            }
            actions.refresh()
        }
    }

    fun act(action: String, invitation: FamilyInvitation) {
        val refused = word("${action}Failed")
        actions.submitRecovering("family-invitation", { session.familyRefusalText(it, refused) }) {
            session.post(
                "/api/v1/identity/team/invitations/${segment(invitation.id)}/$action" +
                    "?team=${segment(session.route.team)}",
                JSONObject(),
            )
            actions.refresh()
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = familyScreenWidth(),
        onRefresh = { actions.refresh() },
        topBar = { NessieTopBar(word("title"), leading = NessieBarLeading.Back { session.emit("back") }) },
    ) {
        NessiePageMargin { NessieNotice(word("subtitle")) }
        NessiePageMargin {
            NessieButtonRow {
                NessieButton(word("inviteGrownUp"), { invite = FamilyInviteKind.GrownUp }, icon = NessieIconName.Plus)
                NessieButton(
                    word("addChild"), { invite = FamilyInviteKind.Child }, variant = NessieButtonVariant.Secondary,
                )
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
        val value = roster.value
        when {
            value == null && roster.failed ->
                NessieErrorState(session.famHouse("parents.error"), onRetry = { actions.refresh() })
            value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            else -> {
                val group: @Composable (FamilyMemberRole) -> Unit = { role ->
                    FamilyPeopleGroup(session, value, role) { removing = it }
                }
                FamilyColumns({
                    group(FamilyMemberRole.Parent)
                    group(FamilyMemberRole.GrownUp)
                }, {
                    group(FamilyMemberRole.Child)
                    if (value.provider) FamilyWaiting(session, value, ::act)
                })
                NessiePageMargin {
                    NessieText(
                        session.familySeatSummary(value), role = NessieTextRole.Footnote,
                        color = NessieColorRole.InkMuted,
                    )
                }
            }
        }
    }
    FamilyInviteSheet(
        session, invite, grownUps = roster.value?.let { it.grownUps + it.invitedGrownUps } ?: 0,
        close = { invite = null },
    ) {
        invite = null
        actions.refresh()
    }
    val asked = removing
    NessieConfirm(
        isPresented = asked != null,
        title = word("removeTitle", "name" to asked?.name.orEmpty()),
        confirmTitle = word("removeConfirm"),
        cancelTitle = session.famHouse("parents.invite.cancel"),
        message = word("removeBody", "name" to asked?.name.orEmpty()),
        destructive = true,
        onConfirm = {
            removing = null
            asked?.let(::remove)
        },
        onDismiss = { removing = null },
    )
}

@Composable
private fun FamilyPeopleGroup(
    session: PageSession,
    roster: FamilyRoster,
    role: FamilyMemberRole,
    remove: (FamilyMember) -> Unit,
) {
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("parents.people.$key", *values)
    val members = roster.members.filter { it.role == role }
    val adults = roster.members.filter { it.role != FamilyMemberRole.Child }
    NessieSection(title = word("groups.${role.key}")) {
        if (members.isEmpty()) NessieListRow(word("none.${role.key}"))
        members.forEach { member ->
            key(member.id) {
                val child = member.role == FamilyMemberRole.Child
                val paid = !child && adults.indexOf(member) >= FAMILY_INCLUDED_GROWN_UPS
                val line = if (child) session.familyAgeLine(member) else member.email
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    FamilyColourMarked(listOf(member.colour), Modifier.weight(1f)) {
                        NessieListRow(
                            if (member.isSelf) word("you", "name" to member.name) else member.name,
                            subtitle = line.ifEmpty { null }, meta = if (paid) word("paidSeat") else null,
                            leading = familyMemberPicture(session, member),
                        )
                    }
                    if (!member.isSelf) {
                        NessieMoreButton(listOf(listOf(
                            NessieMenuItem(word("remove"), NessieIconName.Trash, destructive = true) {
                                remove(member)
                            },
                        )))
                    }
                }
            }
        }
    }
}

@Composable
private fun FamilyWaiting(session: PageSession, roster: FamilyRoster, act: (String, FamilyInvitation) -> Unit) {
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("parents.people.$key", *values)
    NessieSection(title = word("waiting")) {
        if (roster.invitations.isEmpty()) NessieListRow(word("noneWaiting"))
        roster.invitations.forEach { invitation ->
            key(invitation.id) {
                val sent = FamilyDay.instant(invitation.sent)?.let {
                    word("sent", "date" to FamilyDay.shortDay(it, session.copy.locale))
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    NessieListRow(
                        invitation.name.ifEmpty { word("someone") }, modifier = Modifier.weight(1f),
                        subtitle = familyDetails(word("invitedAs.${invitation.role.key}"), sent),
                    )
                    NessieMoreButton(listOf(listOf(
                        NessieMenuItem(word("resend"), NessieIconName.Send) { act("resend", invitation) },
                        NessieMenuItem(word("revoke"), NessieIconName.Trash, destructive = true) {
                            act("revoke", invitation)
                        },
                    )))
                }
            }
        }
    }
}

private fun PageSession.familySeatSummary(roster: FamilyRoster): String {
    val extra = maxOf(0, roster.grownUps - FAMILY_INCLUDED_GROWN_UPS)
    val later = maxOf(0, roster.grownUps + roster.invitedGrownUps - FAMILY_INCLUDED_GROWN_UPS) - extra
    return listOfNotNull(
        famHouse("parents.people.plan"),
        famHouseCount("parents.people.extra", extra).takeIf { extra > 0 },
        famHouseCount("parents.people.extraLater", later).takeIf { later > 0 },
    ).joinToString(" ")
}
