package works.nessie.chat

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Bundle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.UUID

/** A picture the designer painted, with the name it is kept under. */
internal class HomeWidgetPainting(val name: String, val jpeg: ByteArray)

/**
 * The widgets on this phone, and the key the Home Screen reads their values with. An iPhone also has its person's
 * iCloud for them; here they are on the phone alone.
 */
internal object HomeWidgetLibrary {
    /** A key lasts as long as the sign-in it was made with. Opening the app renews it, at most this often. */
    private const val RENEWAL = 6 * 60 * 60 * 1000L
    private const val FEED = "/api/v1/integrations/home-widgets/feed"

    /** Null until they were read from the disk. */
    var records by mutableStateOf<List<HomeWidgetRecord>?>(null)
        private set

    /** Why the widgets of the open team cannot read new values on this phone. */
    var problem by mutableStateOf<String?>(null)
        private set

    private class Connection(val reads: String, val at: Long)

    private val connecting = Mutex()
    private val connected = HashMap<String, Connection>()

    /** Nessie Family has no widgets of its own. */
    fun isOffered(context: Context) = context.packageName != "works.nessie.family"

    fun widgets(route: PageRoute): List<HomeWidgetRecord> =
        records.orEmpty().filter { it.user == route.user && it.team == route.team }

    private suspend fun reload(store: HomeWidgetStore) {
        records = withContext(Dispatchers.IO) { store.all() }
    }

    suspend fun save(
        context: Context, session: PageSession, design: HomeWidgetDesign, earlier: HomeWidgetRecord?,
        painting: HomeWidgetPainting?, keepsPicture: Boolean, content: HomeWidgetContent?,
        teamName: String,
    ): HomeWidgetRecord {
        val route = session.route
        val record = HomeWidgetRecord(
            earlier?.id ?: UUID.randomUUID().toString(), route.user, route.team, teamName, System.currentTimeMillis(),
            design, painting?.name ?: earlier?.picture.takeIf { keepsPicture })
        val store = HomeWidgetStore(context)
        withContext(Dispatchers.IO) {
            store.save(record, painting?.jpeg)
            // The Home Screen begins with what the person saw here. What an earlier design read says nothing of this one.
            val seen = content?.document
            if (seen != null) store.saveContent(record, seen) else store.forgetContent(record)
        }
        changed(context, store, session)
        return record
    }

    suspend fun remove(context: Context, session: PageSession, record: HomeWidgetRecord) {
        val store = HomeWidgetStore(context)
        withContext(Dispatchers.IO) { store.remove(record) }
        changed(context, store, session)
    }

    private suspend fun changed(context: Context, store: HomeWidgetStore, session: PageSession) {
        reload(store)
        HomeWidgetUpdates.changed(context)
        // It goes on when the screen that made the change closes.
        val app = context.applicationContext
        HomeWidgetUpdates.scope.launch { connect(app, session) }
    }

    /** Their person has left, and [PersonStore] took what was theirs. */
    fun forget(context: Context, user: String) {
        val app = context.applicationContext
        HomeWidgetUpdates.scope.launch {
            connecting.withLock { connected.keys.removeAll { it.startsWith("$user/") } }
            withContext(Dispatchers.Main) { reload(HomeWidgetStore(app)) }
            HomeWidgetUpdates.changed(app)
        }
    }

    /** Tells the server what this phone's widgets of the open team read, and keeps the key it answers with. */
    suspend fun connect(context: Context, session: PageSession) = connecting.withLock { renew(context, session) }

    private suspend fun renew(context: Context, session: PageSession) {
        val store = HomeWidgetStore(context)
        if (records == null) withContext(Dispatchers.Main) { reload(store) }
        val route = session.route
        val reading = widgets(route).filter { it.design.readsData }
        val place = "${route.user}/${route.team}"
        val reads = reading.joinToString { "${it.id} ${it.updatedAt}" }
        val last = connected[place]
        val hasFeed = withContext(Dispatchers.IO) { store.hasFeed(route.user, route.team) }
        val isFresh = last != null && last.reads == reads && System.currentTimeMillis() - last.at < RENEWAL
        if (isFresh && hasFeed == reading.isNotEmpty() || reading.isEmpty() && !hasFeed) return
        try {
            val installation = withContext(Dispatchers.IO) { store.installation(route.user) }
            if (reading.isEmpty()) {
                session.exchange("$FEED/${segment(installation)}", "DELETE")
                withContext(Dispatchers.IO) { store.forgetFeed(route.user, route.team) }
            } else {
                val widgets = JSONArray()
                reading.forEach { widgets.put(JSONObject().put("id", it.id).put("data", it.design.sources)) }
                val body = JSONObject().put("installationId", installation).put("widgets", widgets)
                val key = session.exchange(FEED, "PUT", body).obj("data").text("key")
                if (key.isEmpty()) throw IOException("The server gave no key")
                withContext(Dispatchers.IO) {
                    store.saveFeed(HomeWidgetStore.Feed(key, route.origin), route.user, route.team)
                }
            }
            connected[place] = Connection(reads, System.currentTimeMillis())
            problem = null
            HomeWidgetUpdates.changed(context)
        } catch (closed: CancellationException) {
            // The page closed. The next one that opens connects.
            throw closed
        } catch (_: PersonLeft) {
            problem = null
        } catch (error: IOException) {
            val said = (error as? PageFailure)?.detail?.text("message").orEmpty()
            problem = said.ifEmpty { session.adminText("common.forms.actionFailed") }
        }
    }

    // Putting one on the Home Screen from here

    /** Some launchers do not let an app ask for that. */
    fun canPin(context: Context) = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        AppWidgetManager.getInstance(context)?.isRequestPinAppWidgetSupported == true

    /** The launcher asks the person, who may put it anywhere or not at all. */
    fun pin(context: Context, record: HomeWidgetRecord) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val app = context.applicationContext
        HomeWidgetUpdates.scope.launch {
            val store = HomeWidgetStore(app)
            val preview = HomeWidgetViews(app, store).views(record, null, HomeWidgetClock(System.currentTimeMillis()))
            val extras = Bundle().apply { putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW, preview) }
            AppWidgetManager.getInstance(app).requestPinAppWidget(
                ComponentName(app, HomeWidgetProvider::class.java), extras, HomeWidgetProvider.pinned(app, record.id))
        }
    }
}

/** Keeps the key of a signed-in person's widgets new while the app is open. */
@Composable
internal fun HomeWidgetConnection(session: PageSession) {
    val context = LocalContext.current.applicationContext
    if (!HomeWidgetLibrary.isOffered(context)) return
    val visible = visibleReadKey()
    LaunchedEffect(session, visible) { if (visible != null) HomeWidgetLibrary.connect(context, session) }
}
