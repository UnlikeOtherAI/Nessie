package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import works.nessie.ui.*

/**
 * One Nessie Family screen. The same ones are in `packages/screen-bar/src/family.ts` and in `FamilySection` of
 * `ios/Family/FamilyRoute.swift`.
 */
internal enum class FamilySection {
    Home,
    Chats,
    NewChat,
    Chat,
    Lists,
    OneList,
    Calendar,
    Notes,
    Helpers,
    Safe,
    Parents,
    People,
    Child,
    Plan,
    Me,
    Help,
    Setup;

    companion object {
        /** The screen that owns these decoded path segments; null for no family address. */
        fun of(parts: List<String>): FamilySection? {
            if (parts.firstOrNull() != "family") return null
            val rest = parts.drop(1)
            return when (rest.firstOrNull()) {
                null -> Home
                "chat" -> chat(rest)
                "lists" -> if (rest.size == 1) Lists else OneList.takeIf { rest.size == 2 }
                "calendar" -> Calendar.takeIf { rest.size == 1 }
                "notes" -> Notes.takeIf { rest.size <= 2 }
                "helpers" -> Helpers.takeIf { rest.size == 1 }
                "safe" -> Safe.takeIf { rest.size == 1 }
                "parents" -> parents(rest)
                "me" -> Me.takeIf { rest.size == 1 }
                "help" -> Help.takeIf { rest.size == 1 }
                "setup" -> Setup.takeIf { rest.size <= 2 }
                else -> null
            }
        }

        private fun chat(rest: List<String>): FamilySection? = when {
            rest.size == 1 -> Chats
            rest[1] == "new" -> NewChat.takeIf { rest.size == 2 }
            rest.size == 2 -> Chat
            else -> Chat.takeIf { rest.size == 6 && rest[2] == "threads" && rest[4] == "replies" }
        }

        private fun parents(rest: List<String>): FamilySection? = when {
            rest.size == 1 -> Parents
            rest.size == 2 -> when (rest[1]) {
                "people" -> People
                "plan" -> Plan
                else -> null
            }
            rest[1] != "children" -> null
            rest.size == 3 -> Child
            rest.size == 4 -> Child.takeIf { rest[3] == "memories" }
            else -> Child.takeIf { rest.size == 5 && rest[3] == "chats" }
        }
    }
}

internal object FamilyPaths {
    const val HOME = "/family"
    const val CHATS = "/family/chat"
    const val NEW_CHAT = "/family/chat/new"
    const val LISTS = "/family/lists"
    const val CALENDAR = "/family/calendar"
    const val NOTES = "/family/notes"
    const val HELPERS = "/family/helpers"
    const val SAFE = "/family/safe"
    const val PARENTS = "/family/parents"
    const val PEOPLE = "/family/parents/people"
    const val PLAN = "/family/parents/plan"
    const val ME = "/family/me"
    const val HELP = "/family/help"
    const val SETUP = "/family/setup"

    fun list(boardId: String) = "$LISTS/${segment(boardId)}"

    fun conversation(channelId: String) = "$CHATS/${segment(channelId)}"

    fun note(pageId: String) = "$NOTES/${segment(pageId)}"

    fun child(userId: String) = "$PARENTS/children/${segment(userId)}"
}

/** The native Nessie Family host on Android: each family address to its screen. */
@Composable
internal fun FamilyPage(session: PageSession) {
    val parts = session.uri.pathSegments
    // A query only asks the screen for something (`?new=`); taking it off again keeps the screen.
    key(session.route.owner, session.uri.path) {
        when (FamilySection.of(parts)) {
            FamilySection.Home -> FamilyHomePage(session)
            FamilySection.Chats -> FamilyChatsPage(session)
            FamilySection.NewChat -> FamilyNewChatPage(session)
            FamilySection.Chat -> FamilyConversationPage(session)
            FamilySection.Lists -> FamilyListsPage(session)
            FamilySection.OneList -> FamilyListPage(session, parts[2])
            FamilySection.Calendar -> FamilyCalendarPage(session)
            FamilySection.Notes -> FamilyNotesPage(session)
            FamilySection.Helpers -> FamilyHelpersPage(session)
            FamilySection.Safe -> FamilySafePage(session)
            FamilySection.Parents -> FamilyParentsPage(session)
            FamilySection.People -> FamilyPeoplePage(session)
            FamilySection.Child -> FamilyChildPage(session)
            FamilySection.Plan -> FamilyPlanPage(session)
            FamilySection.Me -> FamilyMePage(session)
            FamilySection.Help -> FamilyHelpPage(session)
            FamilySection.Setup -> FamilySetupPage(session)
            null -> FamilyMissingPage(session)
        }
    }
}

/** An address the family has no screen for says so in place. */
@Composable
private fun FamilyMissingPage(session: PageSession) {
    NessieScreen(topBar = { NessieTopBar("", leading = NessieBarLeading.Back { session.emit("back") }) }) {
        NessieEmptyState(session.famHome("native.missing"), icon = NessieIconName.Search)
    }
}
