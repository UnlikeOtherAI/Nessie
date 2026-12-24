package works.nessie.chat

import android.content.Context
import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieSpinner
import works.nessie.ui.NessieTheme
import works.nessie.ui.NessieTopBar
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/** A returning launch can paint a display snapshot before the document starts. */
class AndroidPagesModule : Module() {
    private val preferences get() = requireNotNull(appContext.reactContext)
        .getSharedPreferences("nessie-launch", Context.MODE_PRIVATE)

    private fun returning(origin: String) = preferences.getString("origin", null) == origin &&
        System.currentTimeMillis() - preferences.getLong("visited", 0) in 0L until 7 * 86_400_000L

    override fun definition() = ModuleDefinition {
        Name("NessieAndroidPages")
        Constant("version") { 2 }
        // The Nessie Family screens this build draws (family/FamilyRoute.kt).
        Constant("familySections") { FamilySection.nativeSections }
        Function("returning") { origin: String -> returning(origin) }
        // Same private preference file as the launch marker, for the first frame only.
        // Only the shell's reduced theme and published tab labels/paths go here.
        Function("readAppearance") { origin: String, key: String ->
            if (returning(origin) && (key == "theme" || key == "tabs") &&
                preferences.getString("appearanceOrigin", null) == origin) preferences.getString(key, null) else null
        }
        Function("saveAppearance") { origin: String, key: String, value: String ->
            if ((key == "theme" || key == "tabs") && value.length <= 32768) {
                val update = preferences.edit()
                if (preferences.getString("appearanceOrigin", null) != origin) update.remove("theme").remove("tabs")
                update.putString("appearanceOrigin", origin).putString(key, value).apply()
            }
        }
        Function("remember") { origin: String, signedIn: Boolean ->
            val update = preferences.edit()
            if (signedIn) update.putString("origin", origin).putLong("visited", System.currentTimeMillis())
            else {
                update.clear()
                AndroidSessionStart.clear(requireNotNull(appContext.reactContext))
                ConversationMoves.retire()
                AgentCalls.retire()
                DevSnapshots.clear(requireNotNull(appContext.reactContext))
                ChannelsLaunchCache.clear(requireNotNull(appContext.reactContext))
                PageReadCache.clear()
                OutboxStore.clear()
                OutboxOrder.clear()
                val cacheRoot = java.io.File(requireNotNull(appContext.reactContext).noBackupFilesDir, "nessie-read-cache-v1")
                NativeReadCache.shared.configureDiskRoot(cacheRoot)
                NativeReadCache.shared.clearAllDisk()
            }
            update.apply()
        }
        Function("consumePageBack") { owner: String -> PageBackActions.consume(owner) }
        Function("cancelLaunch") { ChannelsLaunchCache.cancel() }
        Function("finishConsent") { owner: String, state: String, kind: String, url: String ->
            PageConsent.finish(owner, state, kind, url)
        }
        Function("retireScope") { generation: String ->
            preferences.edit().remove("theme").remove("tabs").remove("appearanceOrigin").apply()
            AndroidSessionStart.clear(requireNotNull(appContext.reactContext), generation)
            ConversationMoves.retire(generation)
            AgentCalls.retire(generation)
            // A document can retire on normal navigation. Keep scoped snapshots across reloads.
            DevSnapshots.retire(generation)
            ChannelsLaunchCache.retire(requireNotNull(appContext.reactContext), generation)
            PageReadCache.retire(generation)
            NativeReadCache.shared.retire(generation)
            OutboxStore.clear()
            OutboxOrder.clear()
        }
        View(AndroidPageView::class) {
            Events("onAction")
            Prop("owner") { view: AndroidPageView, value: String -> view.owner = value }
            Prop("presented") { view: AndroidPageView, value: Boolean -> view.presented = value }
            Prop("column") { view: AndroidPageView, value: String? -> view.column = value }
            Prop("palette") { view: AndroidPageView, value: Map<String, String> -> view.palette = value }
        }
    }
}

class AndroidPageView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
    override val shouldUseAndroidLayout = true

    // Expo posts a second measurement after React changes the view bounds.
    // Rotation or navigation may detach the host before that callback runs.
    // Measuring the child then would create a composition without a window.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        if (!isAttachedToWindow) {
            setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
            return
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        requestLayout()
    }

    var owner by mutableStateOf<String?>(null)
    var presented by mutableStateOf(false)
    var column by mutableStateOf<String?>(null)
    var palette by mutableStateOf<Map<String, String>>(emptyMap())
    private val onAction by EventDispatcher()

    init {
        val page = ComposeView(context)
        addView(page, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        page.setContent {
            val id = owner ?: return@setContent
            val language = palette["language"]
            val launch = id.isEmpty() || id == "dock" || id == "loading-tab"
            val send: (String, String) -> Unit = { name, value ->
                onAction(mapOf("owner" to id, "id" to name, "value" to value))
            }
            var copy by remember(language, launch) { mutableStateOf(PageCopy.cached(language, launch)) }
            LaunchedEffect(language, launch) {
                if (copy != null) return@LaunchedEffect
                try {
                    copy = withContext(Dispatchers.IO) { PageCopy.read(context, language, launch) }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { send(if (launch) "unavailable" else "present-web", "") }
            }
            val words = copy
            if (words == null) {
                // Keep hosted routes and retained sheet parents visible until admission.
                // Only the standalone restored page has no presenter underneath it.
                if (!launch && palette["restoring"] == "true" && palette["sheet"] != "true") {
                    val labels = PageCopy.cached(language, true) ?: return@setContent
                    PagesTheme(labels, palette) {
                        NessieScreen { NessieSpinner(label = labels("Loading…")) }
                    }
                }
                return@setContent
            }
            PagesTheme(words, palette) {
                // The dock is removed for the keyboard. Consume the complete
                // keyboard inset before the shell's navigation-bar allowance.
                val keyboard = if (column == null) Modifier.imePadding() else Modifier
                // ModalBottomSheet owns the scrim. An opaque host behind it hides the retained page.
                val surface = if (palette["sheet"] == "true") Modifier else Modifier.background(NessieTheme.palette.surface)
                Box(Modifier.fillMaxSize().then(surface)
                    .then(keyboard).consumeWindowInsets(WindowInsets.systemBars)
                    .padding(bottom = (if (column == null) palette["clearance"]?.toFloatOrNull() ?: 0f else 0f).dp)) {
                    val snapshot = remember(column) { column?.let { runCatching { JSONObject(it) }.getOrNull() } }
                    if (snapshot != null) {
                        val revision = snapshot.optInt("revision")
                        val model = snapshot.obj("model")
                        fun respond(name: String, value: String = "") = onAction(mapOf("owner" to id,
                            "id" to name, "value" to value, "revision" to revision, "columnRevision" to revision))
                        when (id) {
                            "team-picker" -> TeamChooser(model) { respond(it) }
                            "dock" -> ShellDock(model, ::respond)
                            "loading-tab" -> NessieScreen(topBar = { NessieTopBar(model.text("title")) }) {
                                NessieSpinner(label = words("Loading…"))
                            }
                            "more" -> MoreSections(model, words, ::respond)
                            else -> {
                                ShellColumn(model, id.startsWith("panel/"), words, palette["focus"] == "true", ::respond)
                                LaunchedEffect(id, revision) { withFrameNanos { }; respond("presented") }
                            }
                        }
                    } else if (id.isEmpty()) {
                        ReturningHome(words, send)
                    } else {
                        val transport = appContext.registry.getModule("NessieAndroidChat") as NessieChatModule
                        val routes by transport.routes.collectAsState()
                        val route = routes[id] ?: return@Box
                        key(id) {
                            if (palette["restoring"] == "true" && route.address == "/account-menu") {
                                LaunchedEffect(id, route.revision) {
                                    withContext(Dispatchers.IO) { transport.listLaunchAccounts(id) }
                                }
                            }
                            // A fresh credential should restart reads, without discarding a task draft
                            // or automatically repeating a write that may already have reached the server.
                            val session = remember(route, words) {
                                PageSession(route, words, { transport.routes.value.containsKey(id) },
                                    { options, receive -> transport.request(route, options, receive) }, send)
                            }
                            val authorization = remember(session) {
                                val family = context.packageName == "works.nessie.family"
                                ClientsAccountAuthorization(if (family) "family" else "nessie",
                                    if (family) "nessie-family" else "nessie") { url, state ->
                                    PageConsent.request(session, url, state)
                                }
                            }
                            val cacheScope = remember(route.generation, route.address, route.owner) {
                                PageCacheScope(route.generation, route.address, route.owner)
                            }
                            CompositionLocalProvider(LocalGrantRevision provides route.revision,
                                LocalPagePresented provides presented,
                                LocalPageCacheScope provides cacheScope,
                                LocalClientsAccountAuthorization provides authorization,
                                LocalClientMarketingOrigins provides ClientMarketingOrigins(route.adminOrigin, route.teamGoogleReviewURL),
                                LocalPageDictation provides transport.dictation) {
                                if (palette["sheet"] != "true" && session.uri.path != "/account-menu") {
                                    InstalledReleasePrompt(session)
                                }
                                AndroidDestination(session)
                            }
                            if (!route.waitingForAdmin && palette["waitForDirectory"] != "true") LaunchedEffect(id) {
                                withFrameNanos { }
                                session.emit("ready")
                            }
                        }
                    }
                }
            }
        }
    }
}
