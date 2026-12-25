package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/**
 * Who is in the family so far and the two ways to add somebody. The people, the forms and the
 * invitations are the Parents screens' own.
 */
@Composable
internal fun FamilySetupPeople(session: PageSession) {
    fun people(key: String, vararg values: Pair<String, Any?>) = session.famHouse("parents.people.$key", *values)
    var version by remember { mutableIntStateOf(0) }
    var invite by remember { mutableStateOf<FamilyInviteKind?>(null) }
    val read = familyUncachedRead("${session.route.owner}:family-setup-people", version) {
        session.familyRoster(invitations = true)
    }
    val roster = read.value
    when {
        roster == null && read.failed ->
            NessieErrorState(session.famHouse("parents.error"), onRetry = { version++ })
        roster == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        else -> NessieSection(title = session.famHouse("setup.people.slotTitle")) {
            roster.members.forEach { member ->
                key(member.id) {
                    FamilyColourMarked(listOf(member.colour)) {
                        NessieListRow(
                            if (member.isSelf) people("you", "name" to member.name) else member.name,
                            subtitle = session.famHouse("setup.people.roles.${member.role.key}"),
                            leading = familyMemberPicture(session, member),
                        )
                    }
                }
            }
            roster.invitations.forEach { invitation ->
                key(invitation.id) {
                    // No colour yet; the room for one keeps the names in line.
                    FamilyColourMarked(emptyList()) {
                        NessieListRow(
                            invitation.name.ifEmpty { people("someone") },
                            subtitle = people("invitedAs.${invitation.role.key}"),
                        )
                    }
                }
            }
        }
    }
    NessiePageMargin {
        NessieButtonRow {
            NessieButton(people("inviteGrownUp"), { invite = FamilyInviteKind.GrownUp }, icon = NessieIconName.Plus)
            NessieButton(
                people("addChild"), { invite = FamilyInviteKind.Child }, variant = NessieButtonVariant.Secondary)
        }
    }
    FamilyPlanNote(session.famHouse("setup.people.supervision"))
    FamilyInviteSheet(
        session, invite, grownUps = roster?.let { it.grownUps + it.invitedGrownUps } ?: 0,
        close = { invite = null }, initialParent = true,
    ) {
        invite = null
        version++
    }
}
