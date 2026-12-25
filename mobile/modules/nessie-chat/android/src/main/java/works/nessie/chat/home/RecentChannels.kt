package works.nessie.chat

import android.content.SharedPreferences
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.NessieIconName

internal fun recentChannelIds(first: String, previous: List<String>) =
    (listOf(first) + previous).filter(String::isNotBlank).distinct().take(8)

@Composable
internal fun RememberChannelVisit(session: PageSession, id: String) {
    val context = LocalContext.current
    val key = session.route.preferenceKey("recent")
    val presented = LocalPagePresented.current
    LaunchedEffect(key, id, presented) {
        if (!presented || !session.active() || id.isBlank() || '|' in id) return@LaunchedEffect
        val store = PersonStore.preferences(context, PersonPreferences.Menu)
        val previous = store.getString(key, "").orEmpty().split('|')
        store.edit().putString(key, recentChannelIds(id, previous).joinToString("|")).apply()
    }
}

/** Store only IDs. Resolve access, names and destinations from the live directory,
 * including when the conversation is opened beside an already visible sidebar. */
@Composable
internal fun rememberRecentChannels(store: SharedPreferences, key: String, rows: List<DirectoryRow>): List<DirectoryRow> {
    val ids = rememberRecentIds(store, key)
    return remember(ids, rows) {
        val channels = rows.filter { it.icon == NessieIconName.Channel && !it.locked && it.roomId.isNotBlank() }
            .associateBy { it.roomId }
        ids.mapNotNull(channels::get)
    }
}
