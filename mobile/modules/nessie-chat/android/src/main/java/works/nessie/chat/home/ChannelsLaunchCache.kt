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
import java.io.BufferedReader
import java.io.File

private const val WEEK = 7L * 86_400_000
private const val MENU_PAGE_BYTES = 512 * 1024

internal fun DirectoryGroup.launchRows() = entries.filter {
    !it.locked && it.readScope != "channel" && it.path.isNotBlank()
}

/** Keep each JSON array small without dropping the rest of a group or later sections. */
internal fun Sequence<String>.menuPages(maxBytes: Int = MENU_PAGE_BYTES): Sequence<String> = sequence {
    val page = StringBuilder("[")
    var bytes = 2 // brackets
    for (item in this@menuPages) {
        val size = item.toByteArray().size
        if (page.length > 1 && bytes + 1 + size > maxBytes) {
            yield(page.append(']').toString())
            page.setLength(1)
            bytes = 2
        }
        if (page.length > 1) {
            page.append(',')
            bytes++
        }
        page.append(item)
        bytes += size
    }
    if (page.length > 1) yield(page.append(']').toString())
}

private fun cachedRows(rows: JSONArray) = List(rows.length()) { i ->
    val row = rows.getJSONObject(i)
    DirectoryRow(row.text("label"), row.text("key"), NessieIconName.valueOf(row.text("icon")), row.optInt("count"))
}

/** Existing one-line menus remain usable on the first launch after updating. */
private fun BufferedReader.readGroups(header: JSONObject): List<DirectoryGroup> {
    if (header.has("groups")) return header.rows("groups").map {
        DirectoryGroup(it.text("title"), cachedRows(it.getJSONArray("rows")))
    }
    return buildList {
        while (true) {
            val section = JSONObject(readLine() ?: break)
            val rows = mutableListOf<DirectoryRow>()
            val title = section.getString("title")
            repeat(section.getInt("pages")) {
                rows.addAll(cachedRows(JSONArray(checkNotNull(readLine()))))
            }
            add(DirectoryGroup(title, rows))
        }
    }
}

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
            val key = scope(session.route)
            val header = JSONObject().put("scope", key).put("time", System.currentTimeMillis())
                .put("language", session.copy.locale.toLanguageTag()).put("team", directory.teamName)
            // Prepare the display-only pages off the UI thread before taking the scope lock.
            val lines = mutableListOf(header.toString().toByteArray())
            for (group in directory.groups) {
                val pages = group.launchRows().map { row ->
                    JSONObject().put("label", row.title.take(200)).put("key", row.path)
                        .put("icon", row.icon.name).put("count", row.unread).toString()
                }.menuPages().map { it.toByteArray() }.toList()
                if (pages.isEmpty()) continue
                lines.add(JSONObject().put("title", group.title).put("pages", pages.size).toString().toByteArray())
                lines.addAll(pages)
            }
            synchronized(this@ChannelsLaunchCache) {
                if (activeScope == key && session.active()) {
                    val cache = file(context)
                    runCatching {
                        val stream = cache.startWrite()
                        try {
                            for (line in lines) {
                                stream.write(line)
                                stream.write('\n'.code)
                            }
                            cache.finishWrite(stream)
                        }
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
            cache.openRead().bufferedReader().use { reader -> readMenu(reader, origin, language) }
        }.getOrNull()
    }

    private fun readMenu(reader: BufferedReader, origin: String, language: String): CachedDirectory? {
        val data = JSONObject(checkNotNull(reader.readLine()))
        val scope = data.getString("scope")
        val fields = JSONArray(scope)
        check(fields.length() == 4 && fields.getString(0) == origin && (1..3).all { fields.getString(it).isNotEmpty() })
        check(System.currentTimeMillis() - data.getLong("time") in 0 until WEEK)
        if (data.text("language") != language) return null
        val groups = reader.readGroups(data)
        check(groups.isNotEmpty())
        if (activeScope == null) activeScope = scope
        check(activeScope == scope)
        return CachedDirectory(scope, data.text("team"), groups)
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
