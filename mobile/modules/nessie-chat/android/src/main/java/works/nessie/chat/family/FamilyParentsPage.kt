package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import works.nessie.ui.*

/** The newest chat of one child, and whether a parent should look. */
private class FamilyChildLine(val newest: String, val unchecked: Boolean, val alerted: Boolean)

/** The children an unread alert is about; the alerts themselves stay on Home if this cannot be read. */
private suspend fun PageSession.familyAlertedChildren(): Set<String> =
    familyOptional { projRows("/api/v1/messaging/alerts?limit=50&unread=true") }.orEmpty()
        .filter { it.text("readAt").isEmpty() && it.text("kind") == "supervisor_concern" }
        .map { it.obj("supervisorConcern").text("memberUserId") }
        .toSet()

private suspend fun PageSession.familyChildLines(children: List<FamilyMember>): Map<String, FamilyChildLine> {
    val alerted = familyAlertedChildren()
    return children.filter { it.userId.isNotEmpty() }.associate { child ->
        val items = familyOptional {
            projObj("${familyPersonPath(child.userId)}/supervision/conversations").rows("items")
        }
        val chat = items?.firstOrNull()
        val at = chat?.let { FamilyDay.instant(it.text("lastMessageAt")) }
        val newest = when {
            items == null -> famHouse("parents.error")
            chat == null || at == null -> famHouse("parents.children.noChats")
            else -> famHouse(
                "parents.children.newest",
                "helpers" to famList(chat.rows("agents").map { familyChildAgentName(it) }),
                "when" to familyShortWhen(at),
            )
        }
        child.userId to FamilyChildLine(
            newest, items.orEmpty().any { it.optBoolean("unchecked") }, child.userId in alerted,
        )
    }
}

/** `/family/parents` — the children, and the ways to the family's people and plan. */
@Composable
internal fun FamilyParentsPage(session: PageSession) {
    val actions = rememberActions()
    val owner = session.route.owner
    var tick by remember { mutableIntStateOf(0) }
    var invite by remember { mutableStateOf<FamilyInviteKind?>(null) }
    val presented = LocalPagePresented.current
    // The newest chats and their marks are read again while the screen is up, as the web does.
    LaunchedEffect(owner, presented) {
        while (presented) {
            delay(30_000)
            tick++
        }
    }
    val roster = readPageWithPolicy("$owner:family-roster", actions.version, clearOnAccessLoss = true) {
        session.familyRoster(invitations = false)
    }
    val children = roster.value?.children.orEmpty()
    val lines = readPageWithPolicy(
        "$owner:family-children:${children.joinToString { it.userId }}", actions.version + tick,
        clearOnAccessLoss = true,
    ) { session.familyChildLines(children) }.value.orEmpty()
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("parents.$key", *values)

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = familyScreenWidth(),
        onRefresh = { actions.refresh() },
        topBar = { NessieTopBar(word("title"), leading = NessieBarLeading.Back { session.emit("back") }) },
    ) {
        NessiePageMargin { NessieNotice(word("subtitle")) }
        val value = roster.value
        when {
            value == null && roster.failed -> NessieErrorState(word("error"), onRetry = { actions.refresh() })
            value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Cards)
            else -> FamilyColumns({
                if (value.children.isEmpty()) {
                    NessieSection(title = word("children.title"), footer = word("children.told")) {
                        NessieEmptyState(word("children.empty"), icon = NessieIconName.Users)
                    }
                    NessiePageMargin {
                        NessieButton(
                            word("people.addChild"), { invite = FamilyInviteKind.Child },
                            icon = NessieIconName.Plus, fullWidth = true,
                        )
                    }
                } else {
                    NessieSection(title = word("children.title"), footer = word("children.told")) {
                        value.children.forEach { child -> key(child.id) { FamilyChildRow(session, child, lines) } }
                    }
                }
            }, {
                NessieSection {
                    NessieListRow(
                        word("links.people"),
                        subtitle = word(
                            "links.peopleHint",
                            "adults" to session.famHouseCount("parents.links.adults", value.grownUps),
                            "children" to session.famHouseCount("parents.links.children", value.children.size),
                        ),
                        leading = NessieRowLeading.Icon(NessieIconName.Users),
                        accessory = NessieRowAccessory.Chevron, onClick = { session.open(FamilyPaths.PEOPLE) },
                    )
                    NessieListRow(
                        word("links.plan"), subtitle = word("links.planHint"), subtitleLines = 3,
                        leading = NessieRowLeading.Icon(NessieIconName.Document),
                        accessory = NessieRowAccessory.Chevron, onClick = { session.open(FamilyPaths.PLAN) },
                    )
                }
            })
        }
    }
    FamilyInviteSheet(session, invite, grownUps = 0, close = { invite = null }) {
        invite = null
        actions.refresh()
    }
}

@Composable
private fun FamilyChildRow(session: PageSession, child: FamilyMember, lines: Map<String, FamilyChildLine>) {
    val line = lines[child.userId]
    val unchecked = session.famHouse("parents.children.unchecked")
    // Both marks show, as on the web: the pill holds the alert, so "Not checked" then joins the lines.
    val both = line?.alerted == true && line.unchecked
    val detail = listOfNotNull(session.familyAgeLine(child), line?.newest, unchecked.takeIf { both })
        .joinToString("\n")
    FamilyColourMarked(listOf(child.colour)) {
        NessieListRow(
            child.name, subtitle = detail, subtitleLines = 4, leading = familyMemberPicture(session, child),
            accessory = when {
                line?.alerted == true ->
                    NessieRowAccessory.Pill(session.famHouse("parents.children.alert"), NessieTone.Danger)
                line?.unchecked == true -> NessieRowAccessory.Pill(unchecked, NessieTone.Warning)
                else -> NessieRowAccessory.Chevron
            },
            onClick = { if (child.userId.isNotEmpty()) session.open(FamilyPaths.child(child.userId)) },
        )
    }
}
