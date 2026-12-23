package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key

/**
 * One Nessie Family screen the app draws natively. Wire names match `NATIVE_FAMILY_SECTIONS` in
 * `packages/screen-bar/src/family.ts` and `FamilySection` in `ios/Family/FamilyRoute.swift`.
 * Every other family address stays the page's own screen.
 */
internal enum class FamilySection(val wire: String) {
    Chats("chats"),
    Lists("lists"),
    OneList("list"),
    Calendar("calendar");

    companion object {
        val nativeSections: List<String> get() = values().map { it.wire }

        fun of(parts: List<String>): FamilySection? = when {
            parts.firstOrNull() != "family" -> null
            parts.size == 2 && parts[1] == "chat" -> Chats
            parts.size == 2 && parts[1] == "lists" -> Lists
            parts.size == 2 && parts[1] == "calendar" -> Calendar
            parts.size == 3 && parts[1] == "lists" -> OneList
            else -> null
        }
    }
}

internal object FamilyPaths {
    const val CHATS = "/family/chat"
    const val NEW_CHAT = "/family/chat/new"
    const val LISTS = "/family/lists"
    const val CALENDAR = "/family/calendar"

    fun list(boardId: String) = "$LISTS/${segment(boardId)}"

    /** One conversation is the page's own screen. */
    fun conversation(channelId: String) = "$CHATS/${segment(channelId)}"
}

/** The native Nessie Family host on Android: each family address this build draws, to its screen. */
@Composable
internal fun FamilyPage(session: PageSession) {
    val parts = session.uri.pathSegments
    // A query only asks the screen for something (`?new=`); taking it off again keeps the screen.
    key(session.route.owner, session.uri.path) {
        when (FamilySection.of(parts)) {
            FamilySection.Chats -> FamilyChatsPage(session)
            FamilySection.Lists -> FamilyListsPage(session)
            FamilySection.OneList -> FamilyListPage(session, parts[2])
            FamilySection.Calendar -> FamilyCalendarPage(session)
            null -> LaunchedEffect(session.route.owner) { session.emit("present-web") }
        }
    }
}
