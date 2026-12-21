package works.nessie.chat

import android.content.Context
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
        val store = context.getSharedPreferences("channels-layout", Context.MODE_PRIVATE)
        val previous = store.getString(key, "").orEmpty().split('|')
        store.edit().putString(key, recentChannelIds(id, previous).joinToString("|")).apply()
    }
}

/** Store only IDs. Resolve access, names and destinations from the live directory,
 * including when the conversation is opened beside an already visible sidebar. */
@Composable
internal fun rememberRecentChannels(store: SharedPreferences, key: String, rows: List<DirectoryRow>): List<DirectoryRow> {
    fun read() = store.getString(key, "").orEmpty()
    var ids by remember(store, key) { mutableStateOf(read()) }
    DisposableEffect(store, key) {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, changed ->
            if (changed == key || changed == null) ids = read()
        }
        store.registerOnSharedPreferenceChangeListener(listener)
        ids = read()
        onDispose { store.unregisterOnSharedPreferenceChangeListener(listener) }
    }
    return remember(ids, rows) {
        val channels = rows.filter { it.icon == NessieIconName.Channel && !it.locked && it.roomId.isNotBlank() }
            .associateBy { it.roomId }
        ids.split('|').mapNotNull(channels::get)
    }
}
