package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import works.nessie.family.ui.FamChevron
import works.nessie.family.ui.FamRow
import works.nessie.family.ui.FamRowIcon
import works.nessie.family.ui.FamRows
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

    companion object {
        fun named(key: String): FamilyTab? = entries.firstOrNull { it.key == key }
    }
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

/** Whether the screen was opened from another one: it then draws the way back. A section's first screen has none. */
@Composable
internal fun familyPushed(): Boolean = LocalPagePalette.current["familyRoot"] != "true"

/** The way back, on a screen that has one. */
@Composable
internal fun familyLeading(session: PageSession): NessieBarLeading? =
    if (familyPushed()) NessieBarLeading.Back { session.emit("back") } else null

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
