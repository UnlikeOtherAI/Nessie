package works.nessie.chat

import android.content.Context
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The live browser in the corner of the conversation's messages, on a tablet wide enough to keep its words beside
 * it. A phone reaches the browser from the conversation's menu instead.
 */
@Composable
internal fun ConversationBrowserMiniature(
    session: PageSession, route: ConversationRoute, channel: JSONObject, doorway: BrowserDoorway,
) {
    if (LocalConfiguration.current.smallestScreenWidthDp < 600) return
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomEnd) {
        if (maxWidth <= 520.dp) return@BoxWithConstraints
        val width = (maxWidth * 0.34f).coerceIn(208.dp, 288.dp)
        val thread = channel.text("defaultThreadId")
        val owner = doorway.agent?.id.orEmpty()
        var live by remember(thread, owner) { mutableStateOf("") }
        // No other agent's session is ever shown here.
        LaunchedEffect(thread, owner) {
            while (thread.isNotEmpty()) {
                try {
                    live = session.get("/api/v1/executors/threads/${segment(thread)}/browser-sessions?active=1")
                        .rows("sessions").firstOrNull { it.text("agentId") == owner }?.id.orEmpty()
                } catch (failure: PageFailure) {
                    if (failure.code in setOf("HTTP_403", "HTTP_404", "HTTP_410")) live = ""
                }
                delay(5000)
            }
        }
        if (live.isNotEmpty()) {
            key(live) {
                Box(Modifier.padding(NessieSpace.s12).width(width)) {
                    BrowserMiniatureFace(session, live, "${route.roomPath}/tools/browser",
                        doorway.agent?.text("name"))
                }
            }
        }
    }
}

/**
 * How a person left one browser's miniature. Closing it means "not this one": the next browser arrives with its
 * miniature again.
 */
private object BrowserMiniatureChoice {
    private fun store(context: Context) = PersonStore.preferences(context, PersonPreferences.BrowserMiniatures)

    private fun entries(context: Context, route: PageRoute): List<Pair<String, String>> {
        val raw = store(context).getString(PersonStore.key(route, "choices"), null) ?: return emptyList()
        val list = runCatching { JSONArray(raw) }.getOrNull() ?: return emptyList()
        return (0 until list.length()).mapNotNull { index ->
            list.optJSONArray(index)?.let { it.optString(0) to it.optString(1) }
        }
    }

    fun read(context: Context, route: PageRoute, session: String): String =
        entries(context, route).firstOrNull { it.first == session }?.second ?: "shown"

    fun write(context: Context, route: PageRoute, session: String, choice: String) {
        var next = entries(context, route).filter { it.first != session }
        if (choice != "shown") next = next + (session to choice)
        val list = JSONArray()
        next.takeLast(20).forEach { list.put(JSONArray().put(it.first).put(it.second)) }
        store(context).edit().putString(PersonStore.key(route, "choices"), list.toString()).apply()
    }
}

/** `agentName` is null for the person's own browser. */
@Composable
private fun BrowserMiniatureFace(session: PageSession, browser: String, route: String, agentName: String?) {
    val copy = session.copy
    val context = LocalContext.current
    val actions = rememberActions()
    val path = "/api/v1/executors/browser-sessions/${segment(browser)}"
    var choice by remember { mutableStateOf(BrowserMiniatureChoice.read(context, session.route, browser)) }
    var detail by remember { mutableStateOf<JSONObject?>(null) }
    fun choose(next: String) {
        BrowserMiniatureChoice.write(context, session.route, browser, next)
        choice = next
    }
    suspend fun load() {
        try {
            detail = session.get(path)
        } catch (failure: PageFailure) {
            if (failure.code == "HTTP_404") detail = null
        }
    }
    LaunchedEffect(browser) {
        while (true) {
            succeeded { load() }
            delay(5000)
        }
    }
    val title = agentName?.let { copy("%@’s browser", it) } ?: copy("Your browser")
    if (choice == "minimised") {
        val restore = agentName?.let { copy("Show %@’s browser", it) } ?: copy("Show your browser")
        NessieButton(title, { choose("shown") }, Modifier.semantics { contentDescription = restore },
            icon = NessieIconName.ChevronUp, size = NessieButtonSize.Compact)
    }
    if (choice != "shown") return
    val canvas = remember { BrowserCanvas(session, browser, watch = true) }
    LaunchedEffect(canvas.attempt) { canvas.run { succeeded { load() } } }
    val read = detail
    val live = read?.text("status") in setOf("active", "allocating")
    val canControl = read?.optBoolean("canControl") == true
    val leased = read?.optBoolean("controlLeaseActive") == true
    val yours = leased && read?.text("viewerMode") == "controller"
    val someone = leased && !yours && !read?.text("controlledByUserId").isNullOrEmpty()
    val agentDriving = !yours && !someone && !read?.text("runId").isNullOrEmpty()
    val status = when {
        !live -> copy("Browser closed")
        yours -> copy("You have control")
        someone -> copy("Someone else has control")
        agentDriving -> copy("%@ has control", agentName ?: copy("Agent"))
        canControl -> copy("No one has control")
        else -> copy("View only")
    }
    val open = agentName?.let { copy("Open %@’s browser", it) } ?: copy("Open your browser")
    NessieCard {
        MiniaturePicture(session, canvas, Modifier.clickable { session.open(route) }
            .semantics { contentDescription = open })
        Row(verticalAlignment = Alignment.CenterVertically) {
            NessieText(status, Modifier.weight(1f), role = NessieTextRole.Footnote)
            NessieIconButton(NessieIconName.Minus, copy("Minimise preview"), { choose("minimised") },
                size = NessieButtonSize.Compact)
            NessieIconButton(NessieIconName.Close, copy("Hide preview"), { choose("closed") },
                size = NessieButtonSize.Compact)
        }
        if (live && canControl) {
            if (yours) {
                NessieButton(agentName?.let { copy("Hand back to %@", it) } ?: copy("Hand back"), {
                    actions.submit("release", copy("Could not complete this action. Try again.")) {
                        session.exchange("$path/control", "DELETE")
                        load()
                    }
                }, size = NessieButtonSize.Compact, isLoading = actions.busy == "release")
            } else {
                NessieButton(copy("Take control"), { session.open("$route?take=${segment(browser)}") },
                    size = NessieButtonSize.Compact, enabled = !someone)
            }
        }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
    }
}

@Composable
private fun MiniaturePicture(session: PageSession, canvas: BrowserCanvas, modifier: Modifier) {
    val picture = canvas.picture
    Box(modifier.fillMaxWidth().aspectRatio(1.6f).clipToBounds(), contentAlignment = Alignment.Center) {
        if (picture == null) {
            NessieText(session.copy("Waiting for the first picture…"), role = NessieTextRole.Footnote,
                color = NessieColorRole.InkMuted)
        } else {
            val portrait = canvas.viewport.y > canvas.viewport.x
            Image(picture.asImageBitmap(), null, Modifier.fillMaxSize(),
                alignment = Alignment.TopCenter,
                contentScale = if (portrait) ContentScale.Fit else ContentScale.Crop)
        }
    }
}
