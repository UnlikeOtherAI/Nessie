package works.nessie.chat

import android.content.Context
import android.util.Log
import android.view.MotionEvent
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
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import works.nessie.ui.NessieScope
import works.nessie.ui.NessieScopeKind
import works.nessie.ui.NessieTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/** The Compose screens. A returning launch paints the menu of the last run before the session is back. */
class AndroidPagesModule : Module() {
    private val preferences get() = requireNotNull(appContext.reactContext)
        .getSharedPreferences("nessie-launch", Context.MODE_PRIVATE)

    private fun returning(origin: String) = preferences.getString("origin", null) == origin &&
        System.currentTimeMillis() - preferences.getLong("visited", 0) in 0L until 7 * 86_400_000L

    override fun definition() = ModuleDefinition {
        Name("NessieAndroidPages")
        Events("onMemoryTrim")
        OnCreate {
            appContext.reactContext?.let { context ->
                AndroidMemoryReclaimer.register(context) { level ->
                    sendEvent("onMemoryTrim", mapOf("level" to level))
                }
                appContext.backgroundCoroutineScope.launch(Dispatchers.IO) { EarlierBuilds.forget(context) }
            }
        }
        OnDestroy { AndroidMemoryReclaimer.unregister() }
        Function("isLowRamDevice") {
            appContext.reactContext?.let(AndroidMemoryReclaimer::isLowMemoryDevice) ?: false
        }
        Function("readHelpNamespace") { locale: String, namespace: String ->
            if (locale !in PageCopy.languages || !namespace.matches(Regex("^[A-Za-z0-9_-]{1,64}$"))) {
                null
            } else {
                appContext.reactContext?.applicationContext?.assets?.let { assets ->
                    runCatching {
                        assets.open("help/$locale/$namespace.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
                    }.getOrNull()
                }
            }
        }
        Function("returning") { origin: String -> returning(origin) }
        Function("mailboxOrder") { origin: String, user: String, organization: String, team: String ->
            MailboxOrder.saved(requireNotNull(appContext.reactContext), origin, user, organization, team)
        }
        Function("saveMailboxOrder") {
            origin: String, user: String, organization: String, team: String, ids: List<String> ->
            MailboxOrder.save(requireNotNull(appContext.reactContext), origin, user, organization, team, ids)
        }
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
                ConversationMoves.retire()
                AgentCalls.retire()
                DevSnapshots.clear(requireNotNull(appContext.reactContext))
                ChannelsLaunchCache.clear(requireNotNull(appContext.reactContext))
                PageReadCache.clear()
                OutboxStore.clear()
                OutboxOrder.clear()
                ReadScopes.open(requireNotNull(appContext.reactContext))
                NativeReadCache.shared.clearAllDisk()
            }
            update.apply()
        }
        Function("consumePageBack") { owner: String -> PageBackActions.consume(owner) }
        Function("finishConsent") { owner: String, state: String, kind: String, url: String ->
            PageConsent.finish(owner, state, kind, url)
        }
        Function("retireScope") { generation: String ->
            preferences.edit().remove("theme").remove("tabs").remove("appearanceOrigin").apply()
            ConversationMoves.retire(generation)
            AgentCalls.retire(generation)
            // Dev's snapshots stay on the device until somebody signs out.
            DevSnapshots.retire(generation)
            ChannelsLaunchCache.retire(requireNotNull(appContext.reactContext), generation)
            PageReadCache.retire(generation)
            NativeReadCache.shared.retire(generation)
            OutboxStore.clear()
            OutboxOrder.clear()
        }
        // Sign-out only: another team of the same person keeps their unsent words.
        Function("forgetPerson") { userId: String ->
            val context = requireNotNull(appContext.reactContext)
            PersonStore.forget(context, userId)
            if (HomeWidgetLibrary.isOffered(context)) HomeWidgetLibrary.forget(context, userId)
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

    // The screens that wait lie unseen over the open one, and Compose hears a touch whatever React's
    // `pointerEvents` says. A gesture that has begun runs to its end, or it would stay half done.
    private val unseen get() = alpha == 0f

    override fun dispatchTouchEvent(event: MotionEvent): Boolean =
        !(unseen && event.actionMasked == MotionEvent.ACTION_DOWN) && super.dispatchTouchEvent(event)

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean =
        !unseen && super.dispatchGenericMotionEvent(event)

    var owner by mutableStateOf<String?>(null)
    var presented by mutableStateOf(false)
    var column by mutableStateOf<String?>(null)
    var palette by mutableStateOf<Map<String, String>>(emptyMap())
    private val onAction by EventDispatcher()

    /** A menu has no session of its own. What its assistant reads, it reads as any open page of this team. */
    private fun menuSession(copy: PageCopy): PageSession? {
        val transport = appContext.registry.getModule("NessieAndroidChat") as NessieChatModule
        val route = transport.routes.value.values.firstOrNull() ?: return null
        return PageSession(route, copy, { transport.routes.value.containsKey(route.owner) },
            { options, receive -> transport.request(route, options, receive) }) { name, value ->
            onAction(mapOf("owner" to route.owner, "id" to name, "value" to value))
        }
    }

    init {
        val page = ComposeView(context)
        page.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindow)
        addView(page, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        page.setContent {
            val id = owner ?: return@setContent
            val language = palette["language"]
            val launch = id.isEmpty() || id == "dock"
            val send: (String, String) -> Unit = { name, value ->
                onAction(mapOf("owner" to id, "id" to name, "value" to value))
            }
            // Another language keeps the old words until its own are read, so the page and its drafts stay.
            var copy by remember(launch) { mutableStateOf(PageCopy.cached(language, launch)) }
            LaunchedEffect(language, launch) {
                try {
                    copy = withContext(Dispatchers.IO) { PageCopy.read(context, language, launch) }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) {
                    if (copy == null) send("open-or-missing", "")
                    else Log.w("NessiePages", "The words of $language could not be read.")
                }
            }
            val words = copy ?: return@setContent
            // The family's own bar and column keep the system bars' room themselves.
            if (id == FAMILY_CHROME) {
                val model = remember(column) { column?.let { runCatching { JSONObject(it).obj("model") }.getOrNull() } }
                if (model != null) PagesTheme(words, palette) { FamilyChrome(words, model, send) }
                return@setContent
            }
            PagesTheme(words, palette) {
                // The dock is removed for the keyboard. Consume the complete
                // keyboard inset before the shell's navigation-bar allowance.
                val keyboard = if (column == null) Modifier.imePadding() else Modifier
                // ModalBottomSheet owns the scrim. An opaque host behind it hides the retained page.
                // What a family section opened fills the window; the section's first screen stands over the bar.
                val room = palette[if (palette["familyRoot"] == "false") "floor" else "clearance"]
                val surface = if (palette["sheet"] == "true") Modifier else Modifier.background(NessieTheme.palette.surface)
                Box(Modifier.fillMaxSize().then(surface)
                    .then(keyboard).consumeWindowInsets(WindowInsets.systemBars)
                    .padding(bottom = (if (column == null) room?.toFloatOrNull() ?: 0f else 0f).dp)) {
                    val snapshot = remember(column) { column?.let { runCatching { JSONObject(it) }.getOrNull() } }
                    if (snapshot != null) {
                        val revision = snapshot.optInt("revision")
                        val model = snapshot.obj("model")
                        fun respond(name: String, value: String = "") = onAction(mapOf("owner" to id,
                            "id" to name, "value" to value, "revision" to revision, "columnRevision" to revision))
                        when (id) {
                            "team-picker" -> TeamChooser(model) { respond(it) }
                            "dock" -> ShellDock(model, ::respond)
                            "more" -> MoreSections(model, words, ::respond)
                            else -> {
                                // A family's tabs have no Alerts bell on the web.
                                val alerts = words("Alerts").takeIf { context.packageName != "works.nessie.family" }
                                WithHistory({ respond("history", it) }, alerts = alerts) {
                                    val list = @Composable {
                                        ShellColumn(model, words, palette["focus"] == "true", ::respond)
                                    }
                                    if (id.startsWith("menu/")) {
                                        val assistant = remember(id, words) {
                                            AssistantPage(id.removePrefix("menu/"), words, { menuSession(words) },
                                                { onAction(mapOf("owner" to id, "id" to "assistant", "value" to it)) })
                                        }
                                        // A list that is a tab's whole screen; the sidebar beside a page has the row.
                                        val root = id != "menu//settings" && !palette["menuTitle"].isNullOrEmpty() &&
                                            palette["menuLeading"] == "team"
                                        val shell = remember(id, words) {
                                            val open = { path: String -> respond("navigate", path) }
                                            ShellRoot(words, { menuSession(words) }, open) { respond(it) }
                                        }
                                        CompositionLocalProvider(LocalShellRoot provides shell.takeIf { root }) {
                                            WithAssistant(assistant, list)
                                        }
                                    } else list()
                                }
                            }
                        }
                    } else if (id.isEmpty()) {
                        ReturningHome(words, send)
                    } else {
                        val transport = appContext.registry.getModule("NessieAndroidChat") as NessieChatModule
                        val routes by transport.routes.collectAsState()
                        val route = routes[id] ?: return@Box
                        key(id) {
                            // A fresh credential should restart reads, without discarding a task draft
                            // or automatically repeating a write that may already have reached the server.
                            val session = remember(route, words) {
                                PageSession(route, words, { transport.routes.value.containsKey(id) },
                                    { options, receive -> transport.request(route, options, receive) },
                                    keeper = { transport.keep(route.owner, words, send) }, action = send)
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
                                // The notes are the work app's; Nessie Family has none of its own.
                                if (context.packageName != "works.nessie.family" &&
                                    palette["sheet"] != "true" && session.uri.path != "/account-menu") {
                                    InstalledReleasePrompt(session)
                                }
                                HomeWidgetConnection(session)
                                val assistant = remember(session) {
                                    AssistantPage(id, words, { session }, { session.emit("assistant", it) })
                                }
                                val shell = remember(session) {
                                    ShellRoot(words, { session }, session::open) { session.emit(it) }
                                }
                                // Beside a list column the row under the list has the bell instead.
                                val root = session.uri.path in shellRootPages && palette["sheet"] != "true" &&
                                    palette["besideList"] != "true" && palette["history"] == null
                                val alerts = words("Alerts").takeIf { context.packageName != "works.nessie.family" }
                                WithHistory({ session.emit("history", it) }, alerts = alerts) {
                                    CompositionLocalProvider(LocalShellRoot provides shell.takeIf { root }) {
                                        WithAssistant(assistant) { ColumnOrPage(session) }
                                    }
                                }
                            }
                            LaunchedEffect(id) {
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

/** The Projects and Finance menus beside a page have the colours of the lists of the other sections. */
@Composable
private fun ColumnOrPage(session: PageSession) {
    val isColumn = LocalPagePalette.current["sidebarPercent"] != null
    val isMenu = isColumn && session.uri.path in setOf("/projects", "/finance")
    if (isMenu) NessieScope(NessieScopeKind.Navigation) { AndroidDestination(session) } else AndroidDestination(session)
}
