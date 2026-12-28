package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieMoreButton
import works.nessie.ui.NessiePressable
import works.nessie.ui.NessieSheet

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
    val interval = if (model.failed) 5_000L else if (model.run != null) 3_500L else 30_000L
    RefreshVisiblePage(session, read.loading || model.busy, interval, actions::refresh)
    var drawer by remember(model) { mutableStateOf("") }
    var choosesModel by remember(model) { mutableStateOf(false) }
    val openDrawer = { kind: String -> drawer = kind }
    T3Surface {
        Column(Modifier.fillMaxSize().background(T3Ink.Screen.color).imePadding()) {
            T3SessionBar(model, openDrawer)
            Box(Modifier.weight(1f).fillMaxWidth()) {
                val drawing = model.drawing
                if (drawing == null) T3Waiting(model) else {
                    T3History(model, drawing) { session.open("/dev/t3/${segment(machine)}/${segment(it)}") }
                    T3ToEnd(model, drawing, Modifier.align(Alignment.BottomCenter))
                }
            }
            if (model.detail != null) T3Foot(model, { choosesModel = true }, openDrawer)
        }
        if (choosesModel) T3ModelPicker(model) { choosesModel = false }
    }
    val detail = model.detail
    if (drawer.isNotEmpty() && detail != null) {
        NessieSheet(session.dev("t3Session.drawers.$drawer"), true, { drawer = "" }) {
            DevT3Drawer(session, machine, thread, drawer, detail, actions, model.currentRead) { drawer = "" }
        }
    }
}

/** T3's header: a bold title with the project and computer under it, and the session's tools beside it. */
@Composable
private fun T3SessionBar(model: T3SessionModel, openDrawer: (String) -> Unit) {
    val session = model.session
    val edge = T3Ink.Border.color
    // Where a session is the first screen beside a list, the button offers the team, as on every such screen.
    val root = LocalShellRoot.current?.takeIf { LocalPagePalette.current["stackRoot"] == "true" }
    val leading = root?.let { teamLeading(it.copy, it.ask) } ?: NessieBarLeading.Back { session.emit("back") }
    val team = leading as? NessieBarLeading.Menu
    Row(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars).drawBehind {
        drawLine(edge, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
    }.heightIn(min = 56.dp).padding(start = 4.dp, end = 4.dp, bottom = 7.dp),
        verticalAlignment = Alignment.CenterVertically) {
        T3BarButton(if (team == null) NessieIconName.Back else NessieIconName.Menu,
            team?.label ?: session.copy("Back"), 24, press = leading.onClick)
        Column(Modifier.weight(1f).padding(horizontal = 4.dp).semantics(mergeDescendants = true) { heading() }) {
            T3Text(model.title, size = T3Size.Title, weight = FontWeight.Bold, maxLines = 1)
            if (model.subtitle.isNotEmpty()) T3Text(model.subtitle, size = T3Size.Small, ink = T3Ink.Muted,
                maxLines = 1)
        }
        for ((kind, icon) in listOf("terminal" to NessieIconName.Terminal, "branches" to NessieIconName.Merge,
            "workspace" to NessieIconName.Folder)) {
            T3BarButton(icon, session.dev("t3Session.drawers.$kind"), enabled = model.currentRead) { openDrawer(kind) }
        }
        val more = pageBarItems() + root?.let { teamItems(it.copy, it.ask) }.orEmpty()
        if (model.row.optBoolean("canOrganize") && model.currentRead) {
            val label = model.detail?.text("machineLabel").orEmpty()
            DevOrganizeMenu(session, DevOrganizeSubject.thread(model.machine, model.row, label, model.title),
                model.actions, more = more, moved = model.actions::refresh)
        } else if (more.isNotEmpty()) NessieMoreButton(listOf(more))
    }
}

@Composable
private fun T3BarButton(
    icon: NessieIconName, label: String, size: Int = 20, enabled: Boolean = true, press: () -> Unit,
) {
    NessiePressable(press, Modifier.size(if (size > 20) 48.dp else 40.dp, 48.dp).clip(CircleShape)
        .alpha(if (enabled) 1f else 0.4f), NessieFeedback.Fade, enabled, label = label,
        contentAlignment = Alignment.Center) { T3Icon(icon, size.dp, T3Ink.Foreground) }
}

@Composable
private fun T3Waiting(model: T3SessionModel) {
    val session = model.session
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        if (!model.failed && !model.drawFailed) return@Box T3Spinner(24.dp)
        Column(Modifier.padding(32.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
            T3Text(session.dev("work.loadError"), ink = T3Ink.Muted, align = TextAlign.Center)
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
    T3FloatingStatus(drawing.agents, above, drawing.labels.end, modifier.padding(bottom = 4.dp),
        toAgents = model::showAgents) { scope.launch { state.animateScrollToItem(0) } }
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
