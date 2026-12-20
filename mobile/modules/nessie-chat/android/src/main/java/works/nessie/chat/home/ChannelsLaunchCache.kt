package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.io.File

private const val WEEK = 7L * 86_400_000

internal sealed interface LaunchChoice {
    data class Open(val row: DirectoryRow) : LaunchChoice
    data object Retry : LaunchChoice
    data object Unavailable : LaunchChoice
}

internal data class CachedDirectory(val scope: String, val team: String, val groups: List<DirectoryGroup>)

/** Display only. Never persist a grant, a message preview, a command or a permission. */
internal object ChannelsLaunchCache {
    private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "channels-menu-v1"))
    private var pending by mutableStateOf<Pair<String, String>?>(null)
    val queued get() = pending != null
    private var activeScope: String? = null
    private var generation: String? = null
    private fun scope(route: PageRoute) =
        JSONArray(listOf(route.origin, route.user, route.organization, route.team)).toString()

    @Synchronized fun enter(context: Context, route: PageRoute) {
        val next = scope(route)
        if (activeScope != null && next != activeScope) clear(context)
        activeScope = next
        generation = route.generation
        if (pending?.first != next || route.address != "/channels") pending = null
    }

    @Synchronized fun clear(context: Context) {
        activeScope = null
        generation = null
        pending = null
        file(context).delete()
    }

    @Synchronized fun retire(context: Context, retired: String) {
        if (generation == retired) clear(context)
    }

    @Synchronized fun queue(scope: String, path: String) { pending = scope to path }
    @Synchronized fun cancel() { pending = null }
    @Synchronized fun take(route: PageRoute, live: ChannelDirectory): LaunchChoice? {
        val choice = pending ?: return null
        if (scope(route) != choice.first) {
            pending = null
            return null
        }
        val row = live.allRows.find { !it.locked && it.path == choice.second }
        if (row == null && live.awaits(choice.second)) return LaunchChoice.Retry
        pending = null
        return if (row == null) LaunchChoice.Unavailable else LaunchChoice.Open(row)
    }

    suspend fun save(context: Context, session: PageSession, directory: ChannelDirectory) =
        withContext(Dispatchers.IO) {
            val groups = JSONArray()
            directory.groups.forEach { group ->
                val rows = JSONArray()
                // Only allow a previously seen entry to be selected. Resolve it against the next live response.
                for (row in group.rows.flatMap { listOf(it) + it.children }.take(100)) {
                    if (row.locked || row.readScope == "channel" || row.path.isBlank()) continue
                    rows.put(JSONObject().put("label", row.title.take(200)).put("key", row.path)
                        .put("icon", row.icon.name).put("count", row.unread))
                }
                if (rows.length() > 0) groups.put(JSONObject().put("title", group.title).put("rows", rows))
            }
            val key = scope(session.route)
            val bytes = JSONObject().put("scope", key).put("time", System.currentTimeMillis())
                .put("language", session.copy.locale.toLanguageTag()).put("team", directory.teamName)
                .put("groups", groups).toString().toByteArray()
            synchronized(this@ChannelsLaunchCache) {
                if (activeScope == key && session.active() && bytes.size <= 512 * 1024) {
                    val cache = file(context)
                    runCatching {
                        val stream = cache.startWrite()
                        try { stream.write(bytes); cache.finishWrite(stream) }
                        catch (e: Exception) { cache.failWrite(stream); throw e }
                    }
                }
            }
        }

    @Synchronized fun load(context: Context, language: String): CachedDirectory? {
        val origin = context.getSharedPreferences("nessie-launch", Context.MODE_PRIVATE).getString("origin", null)
            ?: return null
        val cache = file(context)
        return runCatching {
            val data = JSONObject(cache.readFully().toString(Charsets.UTF_8))
            val scope = data.getString("scope")
            val fields = JSONArray(scope)
            check(fields.length() == 4 && fields.getString(0) == origin && (1..3).all { fields.getString(it).isNotEmpty() })
            check(System.currentTimeMillis() - data.getLong("time") in 0 until WEEK)
            if (data.text("language") != language) return null
            val groups = data.rows("groups").map { group ->
                DirectoryGroup(group.text("title"), group.rows("rows").map { row ->
                    DirectoryRow(row.text("label"), row.text("key"), NessieIconName.valueOf(row.text("icon")),
                        row.optInt("count"))
                })
            }
            check(groups.isNotEmpty())
            if (activeScope == null) activeScope = scope
            check(activeScope == scope)
            CachedDirectory(scope, data.text("team"), groups)
        }.getOrNull()
    }
}

@Composable
internal fun ReturningHome(copy: PageCopy, send: (String, String) -> Unit) {
    val context = LocalContext.current
    var loaded by remember(copy) { mutableStateOf(false) }
    var cached by remember(copy) { mutableStateOf<CachedDirectory?>(null) }
    LaunchedEffect(copy) {
        cached = withContext(Dispatchers.IO) { ChannelsLaunchCache.load(context, copy.locale.toLanguageTag()) }
        loaded = true
    }
    if (!loaded) return
    val menu = cached
    if (menu == null) ChannelsLaunch(copy) { send("navigate", it) }
    else NessieScope(NessieScopeKind.Navigation) {
        var selected by remember { mutableStateOf<String?>(null) }
        NessieScreen(scrolls = false, topBar = {
            NessieTopBar(menu.team.ifEmpty { copy("Channels") }, actions = listOf(
                NessieBarAction(NessieIconName.Notifications, copy("Alerts")) {
                    ChannelsLaunchCache.cancel()
                    send("navigate", "/alerts")
                }))
        }) {
            LazyColumn {
                menu.groups.forEach { group ->
                    item { NessieSectionHeader(group.title) }
                    itemsIndexed(group.rows) { _, row ->
                        NessieListRow(row.title, leading = NessieRowLeading.Icon(row.icon),
                            isSelected = selected == row.path,
                            meta = if (selected == row.path) copy("Loading…") else null,
                            accessory = row.unread.takeIf { it > 0 }?.let { NessieRowAccessory.Badge(it) },
                            onClick = {
                                selected = row.path
                                ChannelsLaunchCache.queue(menu.scope, row.path)
                                send("wake-web", "")
                            })
                    }
                }
            }
        }
    }
    LaunchedEffect(copy) {
        withFrameNanos { }
        send("ready", "")
    }
}
