package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessiePressable

/**
 * A coding session as T3 Code's own app shows it: its title and tools in the bar, the conversation with finished work
 * folded away, and the composer with T3's model picker.
 */
@Composable
internal fun T3SessionScreen(session: PageSession, machine: String, thread: String) {
    val actions = rememberActions()
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val model = remember(session.route.owner, machine, thread) {
        T3SessionModel(session, machine, thread, actions, context, scope)
    }
    SideEffect { model.session = session }
    val read = devSnapshotRead(session, model.path, actions.version) {
        session.get(devSessionAddress(session, model.path))
    }
    LaunchedEffect(read) { model.take(read) }
    DisposableEffect(model) { onDispose { model.leave() } }
    val interval = if (model.failed) 5_000L else if (model.retries || model.run != null) 3_500L else 30_000L
    RefreshVisiblePage(session, read.loading || model.busy, interval, actions::refresh)
    val environment = model.detail?.text("environmentId")
    var drawer by remember(model, environment) { mutableStateOf("") }
    var choosesModel by remember(model, environment, model.canSend) { mutableStateOf(false) }
    val openDrawer = { kind: String -> drawer = kind }
    val destinations = remember(model, environment) {
        T3Navigation(
            open = { href -> drawer = ""; model.followThread(href) },
            agents = { drawer = "agents" },
        )
    }
    val links = rememberT3ThreadLinks(model)
    T3Surface {
        CompositionLocalProvider(LocalT3Navigation provides destinations, LocalT3ThreadLinks provides links) {
            T3Console(model, openDrawer, { choosesModel = true })
            if (choosesModel && model.canSend) T3ModelPicker(model) { choosesModel = false }
            if (drawer.isNotEmpty() && model.detail != null) T3SessionSheet(model, drawer) { drawer = "" }
        }
    }
}

@Composable
private fun T3Console(model: T3SessionModel, openDrawer: (String) -> Unit, openModels: () -> Unit) {
    Column(Modifier.fillMaxSize().background(T3Ink.Screen.color).imePadding()) {
        T3SessionBar(model, openDrawer)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val drawing = model.drawing
            if (drawing == null) T3Waiting(model) else {
                key(model, model.detail?.text("environmentId")) { T3History(model, drawing) }
                T3ToEnd(model, drawing, Modifier.align(Alignment.BottomCenter))
            }
        }
        if (model.detail != null) T3Foot(model, openModels, openDrawer)
    }
}

/** The session's project and computer under its title, and the session's tools beside it. */
@Composable
private fun T3SessionBar(model: T3SessionModel, openDrawer: (String) -> Unit) {
    val session = model.session
    // Where a session is the first screen beside a list, the button offers the team, as on every such screen.
    val root = LocalShellRoot.current?.takeIf { LocalPagePalette.current["stackRoot"] == "true" }
    val leading = root?.let { teamLeading(it.copy, it.ask) } ?: NessieBarLeading.Back { session.emit("back") }
    T3Bar(model.title, leading, session.copy, model.subtitle) {
        for ((kind, glyph) in listOf("terminal" to T3Glyph.Terminal,
            "branches" to T3Glyph.PointTopleftDownCurvedtoPointBottomrightUp, "workspace" to T3Glyph.Folder)) {
            T3BarButton(glyph, session.dev("t3Session.drawers.$kind"), enabled = model.currentRead) { openDrawer(kind) }
        }
        val more = pageBarItems() + root?.let { teamItems(it.copy, it.ask) }.orEmpty()
        if (model.row.optBoolean("canOrganize") && model.currentRead) {
            val label = model.detail?.text("machineLabel").orEmpty()
            DevOrganizeMenu(session, DevOrganizeSubject.thread(model.machine, model.row, label, model.title),
                model.actions, more = more, button = { T3MoreButton(it, session.copy) }, moved = model.actions::refresh)
        } else if (more.isNotEmpty()) T3MoreButton(listOf(more), session.copy)
    }
}

@Composable
private fun T3Waiting(model: T3SessionModel) {
    val session = model.session
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        if (!model.failed && !model.drawFailed) return@Box T3Spinner(24.dp)
        Column(Modifier.padding(32.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
            T3Text(session.dev("native.bridge.failed"), ink = T3Ink.Muted, align = TextAlign.Center)
            NessiePressable({
                model.drawFailed = false
                model.actions.refresh()
                model.draw()
            }, Modifier.clip(CircleShape).background(T3Ink.Grouped.color), NessieFeedback.Fade) {
                Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 20.dp), contentAlignment = Alignment.Center) {
                    T3Text(session.dev("monitor.retry"), weight = FontWeight.Medium)
                }
            }
        }
    }
}

/** The agents at work and the way back to the end, over the foot of the conversation. */
@Composable
private fun T3ToEnd(model: T3SessionModel, drawing: T3Drawing, modifier: Modifier) {
    val state = model.keeper.state
    val far = with(LocalDensity.current) { 120.dp.roundToPx() }
    val above by remember(state, far) {
        derivedStateOf { state.firstVisibleItemIndex > 1 || state.firstVisibleItemScrollOffset > far }
    }
    val scope = rememberCoroutineScope()
    T3FloatingStatus(drawing.agents, above, drawing.labels, modifier.padding(bottom = 4.dp),
        toAgents = LocalT3Navigation.current.agents) { scope.launch { state.animateScrollToItem(0) } }
}

@Composable
private fun T3Foot(model: T3SessionModel, openModels: () -> Unit, openDrawer: (String) -> Unit) {
    val session = model.session
    val store = rememberClientDraftStore(session, "dev/steer/${model.path}")
    Column(Modifier.fillMaxWidth().background(T3Ink.Screen.color).navigationBarsPadding()
        .padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), Arrangement.spacedBy(8.dp),
        Alignment.CenterHorizontally) {
        val wide = Modifier.widthIn(max = 760.dp).fillMaxWidth()
        val unread = model.failed || !model.detail?.text("bridgeError").isNullOrEmpty()
        val trouble = model.trouble ?: model.actions.error
            ?: if (unread && model.drawing?.rows?.isEmpty() == false) model.emptyMessage else null
        if (trouble != null) T3Text(trouble, wide.background(T3Ink.DangerSoft.color, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 8.dp), T3Size.Small, FontWeight.Medium, T3Ink.Danger)
        for (item in model.requests) Box(wide) { T3RequestCard(model, item) }
        Box(wide) {
            RestoredClientRequest(session, store) { saved ->
                val draft = remember(store) { T3Draft(store, saved) }
                T3Composer(model, draft, openModels, openDrawer)
            }
        }
    }
}
