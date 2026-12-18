package works.nessie.chat

import android.content.Context
import android.view.ViewGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.fillMaxSize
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.NessieTheme

/** Only a last-visit time and the installed API origin survive process death. */
class AndroidPagesModule : Module() {
    private val preferences get() = requireNotNull(appContext.reactContext)
        .getSharedPreferences("nessie-launch", Context.MODE_PRIVATE)

    override fun definition() = ModuleDefinition {
        Name("NessieAndroidPages")
        Constant("version") { 1 }
        Function("returning") { origin: String ->
            preferences.getString("origin", null) == origin &&
                System.currentTimeMillis() - preferences.getLong("visited", 0) in 0L until 7 * 86_400_000L
        }
        Function("remember") { origin: String, signedIn: Boolean ->
            val update = preferences.edit().clear()
            if (signedIn) update.putString("origin", origin).putLong("visited", System.currentTimeMillis())
            update.apply()
        }
        View(AndroidPageView::class) {
            Events("onAction")
            Prop("owner") { view: AndroidPageView, value: String -> view.owner = value }
            Prop("palette") { view: AndroidPageView, value: Map<String, String> -> view.palette = value }
        }
    }
}

class AndroidPageView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
    override val shouldUseAndroidLayout = true
    var owner by mutableStateOf<String?>(null)
    var palette by mutableStateOf<Map<String, String>>(emptyMap())
    private val onAction by EventDispatcher()

    init {
        val page = ComposeView(context)
        addView(page, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        page.setContent {
            val id = owner ?: return@setContent
            val language = palette["language"]
            val launch = id.isEmpty()
            val copy by produceState<PageCopy?>(null, language, launch) {
                value = withContext(Dispatchers.IO) { PageCopy.read(context, language, launch) }
            }
            val words = copy ?: return@setContent
            val send: (String, String) -> Unit = { name, value ->
                onAction(mapOf("owner" to id, "id" to name, "value" to value))
            }
            NessieTheme {
                Box(Modifier.fillMaxSize().consumeWindowInsets(WindowInsets.systemBars)
                    .padding(bottom = (palette["clearance"]?.toFloatOrNull() ?: 0f).dp)) {
                    if (launch) {
                        ChannelsLaunch(words) { send("navigate", it) }
                        LaunchedEffect(Unit) {
                            withFrameNanos { }
                            send("ready", "")
                        }
                    } else {
                        val transport = appContext.registry.getModule("NessieAndroidChat") as NessieChatModule
                        val routes by transport.routes.collectAsState()
                        val route = routes[id] ?: return@Box
                        key(id) {
                            // A fresh credential should restart reads, without discarding a task draft
                            // or automatically repeating a write that may already have reached the server.
                            val session = remember(route, words) {
                                PageSession(route, words, { transport.routes.value[id] == route },
                                    { path, body -> transport.request(route, path, body) }, send)
                            }
                            CompositionLocalProvider(LocalGrantRevision provides route.revision) {
                                AndroidDestination(session)
                            }
                        }
                    }
                }
            }
        }
    }
}
