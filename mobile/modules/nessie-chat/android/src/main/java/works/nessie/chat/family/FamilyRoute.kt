package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieEmptyState
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieTopBar

/**
 * Every Nessie Family screen. The app draws all of them itself; the addresses are the web section's
 * own (`admin/src/family/shell/routes.tsx`), so a link, an alert or a push opens the same screen on
 * either. `More` is the app's own: the list behind the tab bar's last tab. Kept in step with
 * `FamilySection` in `ios/Family/FamilyRoute.swift`.
 */
internal enum class FamilySection {
    Home, More, Chats, Chat, NewChat, Lists, OneList, Calendar, Helpers, Notes, Note, Safe,
    Parents, People, Plan, Child, ChildChat, ChildMemories, Myself, Help, Setup;

    companion object {
        fun of(parts: List<String>): FamilySection? {
            if (parts.firstOrNull() != "family") return null
            val rest = parts.drop(1)
            return when (rest.firstOrNull()) {
                null -> Home
                "more" -> More.takeIf { rest.size == 1 }
                "chat" -> when {
                    rest.size == 1 -> Chats
                    rest.size == 2 -> if (rest[1] == "new") NewChat else Chat
                    rest.size == 6 && rest[2] == "threads" && rest[4] == "replies" -> Chat
                    else -> null
                }
                "lists" -> when (rest.size) { 1 -> Lists; 2 -> OneList; else -> null }
                "calendar" -> Calendar.takeIf { rest.size == 1 }
                "helpers" -> Helpers.takeIf { rest.size == 1 }
                "notes" -> when (rest.size) { 1 -> Notes; 2 -> Note; else -> null }
                "safe" -> Safe.takeIf { rest.size == 1 }
                "me" -> Myself.takeIf { rest.size == 1 }
                "help" -> Help.takeIf { rest.size == 1 }
                "setup" -> Setup.takeIf { rest.size in 1..2 }
                "parents" -> parents(rest)
                else -> null
            }
        }

        private fun parents(rest: List<String>): FamilySection? = when (rest.size) {
            1 -> Parents
            2 -> when (rest[1]) { "people" -> People; "plan" -> Plan; else -> null }
            3 -> Child.takeIf { rest[1] == "children" }
            4 -> ChildMemories.takeIf { rest[1] == "children" && rest[3] == "memories" }
            5 -> ChildChat.takeIf { rest[1] == "children" && rest[3] == "chats" }
            else -> null
        }

        /** The screen a family address opens; null for an address that is not a plain family one. */
        fun at(path: String): FamilySection? {
            if (!path.startsWith("/") || path.startsWith("//") || path.any { it == '\\' || it == '#' || it.isISOControl() }) {
                return null
            }
            val address = path.substringBefore('?')
            if (address.contains("//")) return null
            return of(Uri.parse(path).pathSegments)
        }
    }
}

internal object FamilyPaths {
    const val HOME = "/family"
    const val MORE = "/family/more"
    const val CHATS = "/family/chat"
    const val NEW_CHAT = "/family/chat/new"
    const val LISTS = "/family/lists"
    const val CALENDAR = "/family/calendar"
    const val HELPERS = "/family/helpers"
    const val NOTES = "/family/notes"
    const val SAFE = "/family/safe"
    const val PARENTS = "/family/parents"
    const val PEOPLE = "/family/parents/people"
    const val PLAN = "/family/parents/plan"
    const val MYSELF = "/family/me"
    const val HELP = "/family/help"
    const val SETUP = "/family/setup"

    fun list(boardId: String) = "$LISTS/${segment(boardId)}"
    fun conversation(channelId: String) = "$CHATS/${segment(channelId)}"
    fun note(pageId: String) = "$NOTES/${segment(pageId)}"
    fun child(userId: String) = "$PARENTS/children/${segment(userId)}"
    fun childChat(userId: String, threadId: String) = "${child(userId)}/chats/${segment(threadId)}"
    fun childMemories(userId: String) = "${child(userId)}/memories"
    fun setupStep(step: String) = "$SETUP/$step"

    fun newChat(person: String? = null, helper: String? = null): String =
        Uri.parse(NEW_CHAT).buildUpon().apply {
            if (!person.isNullOrEmpty()) appendQueryParameter("person", person)
            if (!helper.isNullOrEmpty()) appendQueryParameter("helper", helper)
        }.build().toString()
}

/**
 * Addresses other parts of Nessie use for what the family shows on its own screens
 * (`admin/src/family/shell/family-addresses.ts`): an alert, a push or a link in a message names the
 * work address, and the family opens its own.
 */
internal object FamilyAddresses {
    fun family(path: String): String? {
        if (FamilySection.at(path) != null) return path
        if (!path.startsWith("/") || path.startsWith("//")) return null
        val uri = Uri.parse(path)
        val parts = uri.pathSegments
        fun asked(name: String) = uri.getQueryParameter(name).orEmpty()
        return when (parts.firstOrNull()) {
            "channels" -> when {
                parts.size == 2 || parts.size == 4 -> FamilyPaths.conversation(parts[1])
                parts.size == 6 && parts[2] == "threads" && parts[4] == "replies" ->
                    "${FamilyPaths.conversation(parts[1])}/threads/${segment(parts[3])}/replies/${segment(parts[5])}"
                else -> null
            }
            "admin" -> when {
                parts.size >= 4 && parts[1] == "people" && parts[3] == "conversations" ->
                    asked("conversation").let {
                        if (it.isEmpty()) FamilyPaths.child(parts[2]) else FamilyPaths.childChat(parts[2], it)
                    }
                parts.size >= 2 && parts[1] == "people" -> FamilyPaths.PEOPLE
                parts.size >= 2 && parts[1] == "billing" -> FamilyPaths.PLAN
                else -> null
            }
            "settings" -> FamilyPaths.MYSELF.takeIf { parts.size == 2 && parts[1] in setOf("accounts", "profile") }
            "projects" -> when {
                parts.size == 3 && parts[2] == "docs" ->
                    asked("pageId").let { if (it.isEmpty()) FamilyPaths.NOTES else FamilyPaths.note(it) }
                parts.size == 3 && parts[2] == "board" -> FamilyPaths.LISTS
                else -> null
            }
            "knowledge-base" -> FamilyPaths.NOTES
            "agents" -> FamilyPaths.HELPERS
            "calendar" -> FamilyPaths.CALENDAR
            else -> null
        }
    }
}

/** The screen that asked makes way for the one it made: a new chat for its conversation. */
internal fun PageSession.replace(path: String) {
    if (path.startsWith("/") && !path.startsWith("//")) emit("replace", path)
}

/** The native Nessie Family host on Android: every family address, to its screen. */
@Composable
internal fun FamilyPage(session: PageSession) {
    val parts = session.uri.pathSegments
    fun value(index: Int) = parts.getOrNull(index).orEmpty()
    fun asked(name: String) = session.uri.getQueryParameter(name).orEmpty()
    // A query only asks the screen for something (`?new=`); taking it off again keeps the screen.
    key(session.route.owner, session.uri.path) {
        when (FamilySection.of(parts)) {
            FamilySection.Home -> FamilyHomePage(session)
            FamilySection.More -> FamilyMorePage(session)
            FamilySection.Chats -> FamilyChatsPage(session)
            FamilySection.Chat -> FamilyConversationPage(session, value(2), value(4), value(6))
            FamilySection.NewChat ->
                FamilyNewChatPage(session, session.uri.getQueryParameters("person"), asked("helper"))
            FamilySection.Lists -> FamilyListsPage(session)
            FamilySection.OneList -> FamilyListPage(session, value(2))
            FamilySection.Calendar -> FamilyCalendarPage(session)
            FamilySection.Helpers -> FamilyHelpersPage(session, asked("tab"))
            FamilySection.Notes -> FamilyNotesPage(session)
            FamilySection.Note -> FamilyNotePage(session, value(2))
            FamilySection.Safe -> FamilySafePage(session, asked("tab"))
            FamilySection.Parents -> FamilyParentsPage(session)
            FamilySection.People -> FamilyPeoplePage(session)
            FamilySection.Plan -> FamilyPlanPage(session)
            FamilySection.Child -> FamilyChildPage(session, value(3), asked("tab"))
            FamilySection.ChildChat -> FamilyChildChatPage(session, value(3), value(5))
            FamilySection.ChildMemories -> FamilyChildMemoriesPage(session, value(3))
            FamilySection.Myself -> FamilyMePage(session)
            FamilySection.Help -> FamilyHelpPage(session)
            FamilySection.Setup -> FamilySetupPage(session, value(2))
            null -> NessieScreen(topBar = {
                NessieTopBar(session.fam("shell.navigation.logo"), leading = NessieBarLeading.Back { session.emit("back") })
            }) { NessieEmptyState(session.copy("Conversation unavailable"), icon = NessieIconName.CircleHelp) }
        }
    }
}
