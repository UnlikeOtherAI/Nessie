package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import works.nessie.family.ui.FamChevron
import works.nessie.family.ui.FamDiscSize
import works.nessie.family.ui.FamPersonColour
import works.nessie.family.ui.FamRow
import works.nessie.family.ui.FamRowIcon
import works.nessie.family.ui.FamRows
import works.nessie.family.ui.FamSidebar
import works.nessie.family.ui.FamSidebarFoot
import works.nessie.family.ui.FamTabBar
import works.nessie.family.ui.FamTabItem
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieIconName

/** A place the family's tab bar or side column leads to. Kept in step with `FamilyMenu.swift`. */
internal enum class FamilyTab(val key: String, val icon: NessieIconName) {
    Home("home", NessieIconName.Home),
    Chat("chat", NessieIconName.Conversations),
    Lists("lists", NessieIconName.Checklist),
    Calendar("calendar", NessieIconName.Calendar),
    Helpers("helpers", NessieIconName.Sparkles),
    Notes("notes", NessieIconName.Note),
    Safe("safe", NessieIconName.Lock),
    Parents("parents", NessieIconName.ShieldCheck),
    Myself("me", NessieIconName.Person),
    Help("help", NessieIconName.CircleHelp),
    More("more", NessieIconName.More);

    val path: String get() = if (this == Home) FamilyPaths.HOME else "${FamilyPaths.HOME}/$key"

    fun title(copy: PageCopy): String =
        copy.text("Family", if (this == More) "shell.navigation.more" else "shell.sections.$key")
}

/**
 * Whether a screen opens by its address for this person (`familySectionVisible` on the web).
 * Nothing of the Safe or of Parents is ever a supervised member's, and Parents is only a parent's:
 * such an address lands on Home. A grown-up who was not let into the Safe still reaches its page,
 * which says who it is for.
 */
internal fun FamilyViewer.mayOpen(section: FamilySection): Boolean = when (section) {
    FamilySection.Safe -> !supervised
    FamilySection.Parents, FamilySection.People, FamilySection.Plan, FamilySection.Child,
    FamilySection.ChildChat, FamilySection.ChildMemories -> !supervised && parent
    else -> true
}

/**
 * What a person's bar holds and what sits behind More (`FAMILY_NAVIGATION` in
 * `admin/src/navigation/family-sections.ts`). It changes order and number, never what the person
 * may do: a grown-up gets four tabs and More, a child their helpers up front, a young child three
 * tabs and nothing else.
 */
internal data class FamilyMenu(val tabs: List<FamilyTab>, val more: List<FamilyTab>) {
    fun holds(tab: FamilyTab) = tab in tabs || tab in more

    companion object {
        fun of(viewer: FamilyViewer, keepsSafe: Boolean): FamilyMenu = when (viewer.presentation) {
            FamilyPresentation.Young ->
                FamilyMenu(listOf(FamilyTab.Home, FamilyTab.Helpers, FamilyTab.Chat), emptyList())
            FamilyPresentation.Child -> FamilyMenu(
                listOf(FamilyTab.Home, FamilyTab.Helpers, FamilyTab.Chat, FamilyTab.Lists),
                listOf(FamilyTab.Calendar, FamilyTab.Notes, FamilyTab.Myself, FamilyTab.Help))
            FamilyPresentation.GrownUp -> {
                // The Safe is for parents and the grown-ups they let in; Parents is for parents.
                // Neither is ever a supervised member's.
                val adult = !viewer.supervised
                FamilyMenu(
                    listOf(FamilyTab.Home, FamilyTab.Chat, FamilyTab.Lists, FamilyTab.Calendar),
                    listOfNotNull(
                        FamilyTab.Helpers, FamilyTab.Notes,
                        FamilyTab.Safe.takeIf { adult && (viewer.parent || keepsSafe) },
                        FamilyTab.Parents.takeIf { adult && viewer.parent },
                        FamilyTab.Myself, FamilyTab.Help))
            }
        }
    }
}

/** Whether the screen was pushed over another one: it then draws the way back. */
internal val LocalFamilyPushed = compositionLocalOf { false }

/** The way back, on a screen that has one. A section's first screen has none. */
@Composable
internal fun familyLeading(session: PageSession): NessieBarLeading? =
    if (LocalFamilyPushed.current) NessieBarLeading.Back { session.emit("back") } else null

/** What stands at a place in the bar or the column, with what waits there. */
private fun FamilyTab.item(copy: PageCopy, waiting: Map<FamilyTab, Int>, place: String): FamTabItem<FamilyTab> {
    val count = waiting[this] ?: 0
    val title = title(copy)
    return FamTabItem(
        this, title, icon, count,
        spoken = if (count > 0) title + ", " + copy.familyCount("chat.unread", count) else null, tag = place + key,
    )
}

/** The phone's tab bar: the person's own tabs, and More when anything sits behind it. */
@Composable
internal fun FamilyTabBar(
    copy: PageCopy, menu: FamilyMenu, selection: FamilyTab, waiting: Map<FamilyTab, Int>, select: (FamilyTab) -> Unit,
) {
    val shown = menu.tabs + listOfNotNull(FamilyTab.More.takeIf { menu.more.isNotEmpty() })
    FamTabBar(
        shown.map { it.item(copy, waiting, "family.tabs.") },
        chosen = if (selection in menu.tabs) selection else FamilyTab.More, onChoose = select,
        modifier = Modifier.testTag("family.tabs"),
    )
}

/** A tablet's side column: every section at once, and the person at the foot. */
@Composable
internal fun FamilySideColumn(
    session: PageSession, menu: FamilyMenu, selection: FamilyTab, waiting: Map<FamilyTab, Int>, name: String,
    colour: FamPersonColour?, isNarrow: Boolean, modifier: Modifier = Modifier, select: (FamilyTab) -> Unit,
) {
    val copy = session.copy
    FamSidebar(
        session.fam("shell.navigation.logo"), familyArt("mark"),
        (menu.tabs + menu.more).filter { it != FamilyTab.Myself }.map { it.item(copy, waiting, "family.column.") },
        chosen = selection, isNarrow = isNarrow, onChoose = select, modifier = modifier.testTag("family.column"),
    ) {
        FamSidebarFoot(
            name.ifEmpty { FamilyTab.Myself.title(copy) }, isChosen = selection == FamilyTab.Myself,
            isNarrow = isNarrow,
            onClick = { select(FamilyTab.Myself) }, modifier = Modifier.testTag("family.column.me"),
        ) { FamilyDisc(session, session.route.user, name, colour, FamDiscSize.Regular) }
    }
}

/** `/family/more` — the list behind the phone's last tab: what does not fit on the bar. */
@Composable
internal fun FamilyMorePage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) {
        val viewer = session.familyViewer()
        FamilyMenu.of(viewer, session.familyKeepsSafe(viewer))
    }
    FamilyScreen(session, session.fam("shell.navigation.more")) {
        FamilyStack {
            FamilyLoad(session, read, session.fam("home.card.failed"), rows = 4, retry = actions::refresh) { menu ->
                FamRows(menu.more) { tab ->
                    FamRow(
                        tab.title(session.copy), Modifier.testTag("family.more.${tab.key}"),
                        onClick = { session.open(tab.path) }, mark = { FamRowIcon(tab.icon) },
                        trailing = { FamChevron() },
                    )
                }
            }
        }
    }
}
