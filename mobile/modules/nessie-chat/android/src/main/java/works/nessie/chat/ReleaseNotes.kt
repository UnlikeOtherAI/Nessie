package works.nessie.chat

import android.content.Context
import android.os.Build
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private fun PageSession.releaseText(key: String) = copy.text("ReleaseNotes", key)
private fun Context.releasePreferences() = PersonStore.preferences(this, PersonPreferences.ReleaseNotes)

internal fun clearInstalledReleaseCache() { InstalledRelease.clear() }

private data class InstalledRelease(val version: String, val build: String, val notes: List<JSONObject>) {
    companion object {
        @Volatile private var cached: InstalledRelease? = null

        fun clear() { cached = null }

        @Suppress("DEPRECATION")
        suspend fun read(context: Context) = cached ?: withContext(Dispatchers.IO) {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            val version = info.versionName.orEmpty()
            val number = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
            val json = context.assets.open("release-notes.json").bufferedReader().use { it.readText() }
            InstalledRelease(version, "$version/$number", JSONArray(json).rows()).also { cached = it }
        }
    }

    // Runs on the main thread, shared across retained pages and both tablet columns.
    fun claim(context: Context, user: String): List<JSONObject> {
        val preferences = context.releasePreferences()
        if (user.isBlank() || notes.isEmpty() || preferences.getString("build.$user", null) == build) {
            return emptyList()
        }
        val seen = preferences.getStringSet("ids.$user", null)
        preferences.edit().putString("build.$user", build)
            .putStringSet("ids.$user", notes.map { it.id }.toSet()).apply()
        if (preferences.getBoolean("muted.$user", false)) return emptyList()
        return if (seen == null) notes.take(10) else notes.filterNot { it.id in seen }
    }
}

@Composable
internal fun InstalledReleasePrompt(session: PageSession) {
    val context = LocalContext.current
    val user = session.route.user
    val active = pageCanAcknowledge()
    val switching = LocalPagePalette.current["switchingTab"] == "true"
    var release by remember(user) { mutableStateOf<InstalledRelease?>(null) }
    LaunchedEffect(user, active, switching) {
        if (!active || switching || release != null) return@LaunchedEffect
        // Let launch and rapid tab switches settle before claiming and presenting release notes.
        delay(600)
        val installed = InstalledRelease.read(context)
        if (!session.active()) return@LaunchedEffect
        val added = installed.claim(context, user)
        if (added.isNotEmpty()) release = installed.copy(notes = added)
    }
    release?.let { ReleaseNotesSheet(session, it) { release = null } }
}

@Composable
internal fun NewsReleaseRows(session: PageSession, showsInternal: Boolean) {
    val context = LocalContext.current
    var reading by remember { mutableStateOf(false) }
    var privateNotes by remember { mutableStateOf(false) }
    NessieSection {
        NessieListRow(session.releaseText("title"), accessory = NessieRowAccessory.Chevron,
            onClick = { reading = true })
        if (showsInternal) {
            NessieListRow(session.releaseText("internal"), accessory = NessieRowAccessory.Chevron,
                onClick = { privateNotes = true })
        }
    }
    if (reading) {
        val release by produceState<InstalledRelease?>(null) { value = InstalledRelease.read(context) }
        release?.let { ReleaseNotesSheet(session, it) { reading = false } }
    }
    if (showsInternal && privateNotes) {
        NessieSheet(session.releaseText("internal"), true, { privateNotes = false }, size = NessieSheetSize.Large) {
            InternalReleaseNotes(session)
        }
    }
}

@Composable
private fun ReleaseNotesSheet(session: PageSession, release: InstalledRelease, close: () -> Unit) {
    val preferences = LocalContext.current.releasePreferences()
    val key = "muted." + session.route.user
    var muted by remember(key) { mutableStateOf(preferences.getBoolean(key, false)) }
    var limit by remember { mutableIntStateOf(10) }
    NessieSheet(session.releaseText("title"), true, close, subtitle = release.version, size = NessieSheetSize.Large) {
        NessieSection(footer = session.releaseText("english")) {
            NessieSwitchRow(session.releaseText("mute"), muted, {
                muted = it
                preferences.edit().putBoolean(key, it).apply()
            })
        }
        if (release.notes.isEmpty()) NessieEmptyState(session.releaseText("empty"), icon = NessieIconName.Announcements)
        ReleaseEntries(release.notes.take(limit))
        if (limit < release.notes.size) NessieLoadMore(NessiePagingState.More, { limit += 10 })
    }
}

@Composable
private fun ReleaseEntries(notes: List<JSONObject>) {
    notes.forEach { note ->
        NessiePageMargin {
            NessieCard {
                NessieCardHeader(note.text("title"), eyebrow = note.text("date"))
                val lines = note.getJSONArray("changes")
                for (index in 0 until lines.length()) NessieText(lines.getString(index), role = NessieTextRole.Body)
            }
        }
    }
}

@Composable
private fun InternalReleaseNotes(session: PageSession) {
    val key = visibleReadKey() ?: return
    var notes by remember(key, session) { mutableStateOf(emptyList<JSONObject>()) }
    var before by remember(key, session) { mutableStateOf("") }
    var paging by remember(key, session) { mutableStateOf<NessiePagingState>(NessiePagingState.Loading) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(key, session, attempt) {
        paging = NessiePagingState.Loading
        try {
            val query = if (before.isEmpty()) "" else "?before=" + segment(before)
            val page = session.projObj("/api/v1/billing-platform/news/internal-release-notes$query")
            notes = notes + page.rows("notes")
            before = page.text("before")
            paging = if (before.isEmpty()) NessiePagingState.Finished else NessiePagingState.More
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            notes = emptyList()
            before = ""
            paging = NessiePagingState.Failed(session.releaseText("failed"))
        }
    }
    NessiePageMargin { NessieNotice(session.releaseText("internalAudience")) }
    ReleaseEntries(notes)
    NessieLoadMore(paging, { attempt++ })
}
