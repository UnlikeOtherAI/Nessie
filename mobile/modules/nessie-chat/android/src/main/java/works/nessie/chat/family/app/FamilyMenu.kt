package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieScope
import works.nessie.ui.NessieScopeKind
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenSurface
import works.nessie.ui.NessieScreenWidth
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSkeleton
import works.nessie.ui.NessieTabBar
import works.nessie.ui.NessieTabItem
import works.nessie.ui.NessieTone
import works.nessie.ui.NessieTopBar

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

/** The phone's tab bar: the person's own tabs, and More when anything sits behind it. */
@Composable
internal fun FamilyTabBar(
    copy: PageCopy, menu: FamilyMenu, selection: FamilyTab, waiting: Map<FamilyTab, Int>, select: (FamilyTab) -> Unit,
) {
    val shown = menu.tabs + listOfNotNull(FamilyTab.More.takeIf { menu.more.isNotEmpty() })
    Box(Modifier.testTag("family.tabs")) {
        NessieTabBar(
            value = if (selection in menu.tabs) selection else FamilyTab.More,
            onChange = select,
            items = shown.map { NessieTabItem(it, it.title(copy), it.icon, badge = waiting[it] ?: 0) },
        )
    }
}

/** A tablet's side column: every section at once, and the person at the foot. */
@Composable
internal fun FamilySideColumn(
    copy: PageCopy, menu: FamilyMenu, selection: FamilyTab, waiting: Map<FamilyTab, Int>, name: String,
    select: (FamilyTab) -> Unit,
) {
    @Composable
    fun row(tab: FamilyTab, title: String = tab.title(copy)) {
        val selected = selection == tab
        val count = waiting[tab] ?: 0
        key(tab) {
            NessieListRow(
                title,
                modifier = Modifier.testTag("family.column.${tab.key}"),
                leading = NessieRowLeading.Icon(tab.icon, if (selected) NessieTone.Accent else NessieTone.Neutral),
                accessory = if (count > 0) NessieRowAccessory.Badge(count) else null,
                isEmphasized = selected,
                isSelected = selected,
                titleLines = 1,
                onClick = { select(tab) },
            )
        }
    }
    NessieScope(NessieScopeKind.Navigation) {
        NessieScreen(
            modifier = Modifier.testTag("family.column"),
            surface = NessieScreenSurface.Grouped,
            width = NessieScreenWidth.Full,
            topBar = { NessieTopBar(copy.text("Family", "shell.navigation.logo")) },
        ) {
            NessieSection { (menu.tabs + menu.more).filter { it != FamilyTab.Myself }.forEach { row(it) } }
            NessieSection { row(FamilyTab.Myself, name.ifEmpty { FamilyTab.Myself.title(copy) }) }
        }
    }
}

/** `/family/more` — the list behind the phone's last tab: what does not fit on the bar. */
@Composable
internal fun FamilyMorePage(session: PageSession) {
    val read = readPage(session.route.owner, 0) {
        val viewer = session.familyViewer()
        FamilyMenu.of(viewer, session.familyKeepsSafe(viewer))
    }
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { NessieTopBar(session.fam("shell.navigation.more"), leading = familyLeading(session)) },
    ) {
        val menu = read.value
        if (menu == null) {
            NessieSkeleton(count = 4)
        } else {
            NessieSection {
                menu.more.forEach { tab ->
                    key(tab) {
                        NessieListRow(
                            tab.title(session.copy),
                            modifier = Modifier.testTag("family.more.${tab.key}"),
                            leading = NessieRowLeading.Icon(tab.icon, NessieTone.Accent),
                            accessory = NessieRowAccessory.Chevron,
                            titleLines = 1,
                            onClick = { session.open(tab.path) },
                        )
                    }
                }
            }
        }
    }
}
