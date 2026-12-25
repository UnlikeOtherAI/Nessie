package works.nessie.chat

import android.content.SharedPreferences
import android.util.Log
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/**
 * A tab's root: its bar holds Alerts and the recent channels, as every tab root on the web does.
 * [open] goes to an address, [ask] asks the core for something, and [session] reads the names of the recent channels.
 */
internal class ShellRoot(
    val copy: PageCopy, val session: () -> PageSession?, val open: (String) -> Unit, val ask: (String) -> Unit,
)

/** Null everywhere but on the screen that is a tab's root. */
internal val LocalShellRoot = compositionLocalOf<ShellRoot?> { null }

/** The tab roots that are pages of their own. Lists the core draws are roots too (`AndroidPagesModule.kt`). */
internal val shellRootPages =
    setOf("/projects", "/knowledge-base", "/search", "/finance", "/finance/live", "/comms", "/admin", "/dev")

/** The team, where a list fills a tab's first screen: nothing lies beneath it to go back to. */
internal fun teamLeading(copy: PageCopy, ask: (String) -> Unit) =
    NessieBarLeading.Menu(copy("Switch team")) { ask("team-picker") }

/** What such a screen offers under More about the person and the team. */
internal fun teamItems(copy: PageCopy, ask: (String) -> Unit) = listOf(
    NessieMenuItem(copy("Account"), NessieIconName.Person) { ask("account") },
    NessieMenuItem(copy("Switch team"), NessieIconName.Team) { ask("team-picker") },
)

/** Unread alerts, or the billing reminder that keeps the bell marked. Focus mode shows neither. */
internal fun shellAlertCount(palette: Map<String, String>, read: Int? = null): Int =
    if (palette["focus"] == "true") 0
    else maxOf(read ?: palette["unreadAlerts"]?.toIntOrNull() ?: 0, remindersIn(palette))

internal fun alertsAction(copy: PageCopy, count: Int, open: (String) -> Unit) =
    NessieBarAction(NessieIconName.Notifications, copy("Alerts"), count) { open("/alerts") }

internal fun recentChannelsItem(copy: PageCopy, show: () -> Unit) =
    NessieMenuItem(copy("Recent channels"), NessieIconName.History, onClick = show)

/** The recent channels as (id, name). */
@Composable
internal fun RecentChannelsSheet(
    copy: PageCopy, channels: List<Pair<String, String>>, close: () -> Unit, choose: (String) -> Unit,
) {
    NessieActions(copy("Recent channels"), true, close, channels.map { (id, name) ->
        NessieMenuItem(name, NessieIconName.Channel) { close(); choose(id) }
    })
}

/** The IDs of the channels opened lately on this device, newest first, kept up to date. */
@Composable
internal fun rememberRecentIds(store: SharedPreferences, key: String): List<String> {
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
    return remember(ids) { ids.split('|').filter(String::isNotBlank) }
}

/** What a tab root adds to its bar. */
internal class ShellControls(val alerts: NessieBarAction, val recents: NessieMenuItem?)

/** The controls of the tab root this bar belongs to, and the sheet its recent channels open in. */
@Composable
internal fun shellControls(): ShellControls? {
    val root = LocalShellRoot.current ?: return null
    val context = LocalContext.current
    val session = remember(root) { root.session() }
    val store = remember { PersonStore.preferences(context, PersonPreferences.Menu) }
    val ids = session?.let { rememberRecentIds(store, it.route.preferenceKey("recent")) }.orEmpty()
    var shown by remember(root) { mutableStateOf(false) }
    if (shown && session != null) RecentSheet(root, session, ids) { shown = false }
    return ShellControls(
        alertsAction(root.copy, shellAlertCount(LocalPagePalette.current), root.open),
        if (ids.isEmpty()) null else recentChannelsItem(root.copy) { shown = true },
    )
}

/** Only IDs are kept, so names are read when asked for: a channel that is gone or closed is left out. */
@Composable
private fun RecentSheet(root: ShellRoot, session: PageSession, ids: List<String>, close: () -> Unit) {
    var names by remember(ids) { mutableStateOf<Map<String, String>?>(null) }
    var failed by remember(ids) { mutableStateOf(false) }
    LaunchedEffect(session.route.owner, ids) {
        try {
            names = session.page("/api/v1/messaging/channels").rows("data")
                .filter { it.text("type") != "dm" }.associate { it.id to it.text("label") }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieShell", "The recent channels were not read", error)
            failed = true
        }
    }
    val found = names
    if (found == null) {
        val word = if (failed) "Could not complete this action. Try again." else "Loading…"
        NessieActions(root.copy("Recent channels"), true, close,
            listOf(NessieMenuItem(root.copy(word), enabled = false) {}))
    } else {
        RecentChannelsSheet(root.copy, ids.mapNotNull { id -> found[id]?.let { id to it } }, close) { id ->
            root.open("/channels/$id")
        }
    }
}
