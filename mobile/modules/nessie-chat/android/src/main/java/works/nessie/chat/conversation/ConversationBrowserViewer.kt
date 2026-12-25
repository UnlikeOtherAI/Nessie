package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** One live cloud browser: its picture, what the viewer may do with it, and the controls of whoever drives. */
@Composable
internal fun BrowserViewer(
    session: PageSession, browser: String,
    /** An agent's window is sized through its conversation; empty where the browser stands on its own. */
    thread: String, claim: Boolean,
    /** Take control was pressed on the conversation's miniature: claim once, whoever's run this is. */
    takeRequested: Boolean, handBackTo: String, ended: () -> Unit,
) {
    val copy = session.copy
    val path = "/api/v1/executors/browser-sessions/${segment(browser)}"
    val actions = rememberActions()
    val canvas = remember(browser) { BrowserCanvas(session, browser) }
    var detail by remember(browser) { mutableStateOf<JSONObject?>(null) }
    // The server no longer shows this browser: it closed, or it is not this person's to watch.
    var gone by remember(browser) { mutableStateOf(false) }
    var askShare by remember(browser) { mutableStateOf(false) }
    var claimed by remember(browser) { mutableStateOf(false) }
    suspend fun load() {
        try {
            detail = session.get(path)
            gone = false
        } catch (failure: PageFailure) {
            if (failure.code == "HTTP_404") {
                detail = null
                gone = true
            }
        }
    }
    fun take(sharedWithTeam: Boolean) = actions.submit("take", copy("Couldn’t take control — try Take control above.")) {
        val body = JSONObject()
        if (sharedWithTeam) body.put("sharedWithTeamConfirmed", true)
        session.exchange("$path/control", "POST", body)
        load()
        if (canvas.inputStopped) canvas.reconnect()
    }
    fun change(id: String, to: String, method: String, after: () -> Unit = {}) =
        actions.submit(id, copy("Could not complete this action. Try again.")) {
            session.exchange(to, method, if (method == "POST") JSONObject() else null)
            load()
            after()
        }
    LaunchedEffect(browser) {
        while (true) {
            succeeded { load() }
            delay(5000)
        }
    }
    LaunchedEffect(browser, canvas.attempt) { canvas.run { succeeded { load() } } }

    if (gone) {
        NessieEmptyState(copy("This browser has closed."), icon = NessieIconName.Globe)
        return
    }
    val read = detail
    if (read == null) {
        NessieSpinner(label = copy("Connecting to the browser…"))
        return
    }
    val live = read.text("status") in setOf("active", "allocating")
    val canControl = read.optBoolean("canControl")
    val controlling = read.text("viewerMode") == "controller"
    val resumed = read.text("runId").isEmpty()
    val direct = read.text("agentId").isEmpty()
    val canDrive = controlling && canControl && live && canvas.connected && !canvas.inputStopped
    fun requestTake() {
        if (direct && read.text("sessionKind") == "team") askShare = true else take(false)
    }
    // "Open computer" brings the browser back for the person to drive, so its controls are claimed once.
    LaunchedEffect(claim, takeRequested, read.text("status"), canControl) {
        val brought = claim && resumed && read.text("controlledByUserId").isEmpty()
        val pressed = takeRequested && !controlling && !read.optBoolean("controlLeaseActive")
        if (!claimed && canControl && read.text("status") == "active" && (brought || pressed)) {
            claimed = true
            requestTake()
        }
    }
    val status = when {
        !live -> copy("This browser has closed.")
        !canControl -> copy("You can watch this browser, but only its private owner can take control.")
        canvas.inputStopped -> copy("Control connection stopped. Reconnect.")
        controlling -> if (canvas.connected) copy("You are driving.") else copy("Reconnecting controls…")
        read.optBoolean("controlLeaseActive") -> copy("Someone is driving.")
        else -> copy("Take control to use this browser.")
    }

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            NessieText(
                if (direct) copy("Your browser") else copy("%@ browser", read.text("agentName")),
                Modifier.weight(1f), role = NessieTextRole.Heading,
            )
            NessiePill(if (live) copy("Live") else copy("Closed"),
                tone = if (live) NessieTone.Success else NessieTone.Info)
        }
        NessieText(status, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        if (canDrive) BrowserNavigation(session, canvas) { change("home", "$path/home", "POST") }
        if (live && (if (direct) canDrive else thread.isNotEmpty())) {
            val stated = read.obj("viewport")
            val size = canvas.viewport.takeIf { it != Offset.Zero }
                ?: Offset(stated.optInt("width").toFloat(), stated.optInt("height").toFloat())
            BrowserWindowPicker(session, size.x.toInt(), size.y.toInt(), actions.busy == null) { preset ->
                val agent = read.text("agentId")
                val target = if (agent.isEmpty()) "$path/viewport"
                    else "/api/v1/executors/threads/${segment(thread)}/agents/${segment(agent)}/browser/viewport"
                // The server keeps the size while somebody else is in the same browser.
                actions.submitRecovering("viewport", { failure ->
                    val code = (failure as? PageFailure)?.detail?.text("code")
                    copy(if (code == "CLOUD_BROWSER_SHARED") "Someone else is using this browser right now. Its " +
                        "size can change once you are the only one in it."
                        else "Could not complete this action. Try again.")
                }) {
                    session.exchange(target, "POST",
                        cardJson("width" to preset.width, "height" to preset.height))
                    load()
                }
            }
        }
        BrowserSurface(session, canvas, canDrive)
        if (canDrive) BrowserKeyboard(session, canvas)
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        if (resumed) BrowserCountdown(session, read.text("expiresAt")) {
            actions.submit("continue", copy("Couldn’t keep the browser open.")) {
                session.exchange("$path/continue", "POST", JSONObject())
                load()
            }
        }
        if (live && canControl) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                if (canvas.inputStopped) NessieButton(copy("Reconnect"), { canvas.reconnect() })
                if (!controlling) {
                    NessieButton(copy("Take control"), { requestTake() }, variant = NessieButtonVariant.Primary,
                        isLoading = actions.busy == "take")
                } else if (!resumed || direct) {
                    NessieButton(copy("Hand back"), { change("release", "$path/control", "DELETE") },
                        isLoading = actions.busy == "release")
                }
                // A browser the person brought back is theirs to close: that is what hands a sign-in card back.
                if (resumed && canDrive) {
                    NessieButton(
                        if (handBackTo.isEmpty()) copy("Done") else copy("Hand back to %@", handBackTo),
                        { change("end", path, "DELETE", ended) }, variant = NessieButtonVariant.Primary,
                        isLoading = actions.busy == "end",
                    )
                }
            }
        }
    }
    NessieConfirm(
        askShare, copy("Share your sign-ins with the whole team?"), copy("Share with the team"), copy("Cancel"),
        onConfirm = { take(true) }, onDismiss = { askShare = false },
        message = copy("Anything you sign in to while you control the team browser is saved there, and every agent " +
            "of this team can use it."),
        destructive = false,
    )
}

@Composable
private fun BrowserNavigation(session: PageSession, canvas: BrowserCanvas, home: () -> Unit) {
    val copy = session.copy
    var address by remember(canvas.browser) { mutableStateOf("") }
    LaunchedEffect(canvas.pageUrl) { address = canvas.pageUrl }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessieChipStrip(contentPadding = PaddingValues()) {
            NessieChip(copy("Back"), onClick = { canvas.send(cardJson("type" to "back")) })
            NessieChip(copy("Forward"), onClick = { canvas.send(cardJson("type" to "forward")) })
            NessieChip(copy("Reload"), onClick = { canvas.send(cardJson("type" to "reload")) })
            NessieChip(copy("Home"), onClick = home)
        }
        NessieTextField(address, { address = it }, copy("Address"))
        // Only a whole HTTPS address is followed.
        NessieButton(copy("Go to address"), {
            val url = address.trim()
            if (url.startsWith("https://")) canvas.send(cardJson("type" to "navigate", "url" to url))
        }, size = NessieButtonSize.Compact)
        if (canvas.tabs.size > 1) {
            NessieText(copy("Open tabs"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            NessieChipStrip(contentPadding = PaddingValues()) {
                canvas.tabs.forEach { tab ->
                    NessieChip(tab.title.ifEmpty { copy("Tab") }, onClick = {
                        canvas.send(cardJson("type" to "switch_tab", "targetId" to tab.id))
                    })
                }
            }
        }
    }
}

@Composable
private fun BrowserKeyboard(session: PageSession, canvas: BrowserCanvas) {
    val copy = session.copy
    var text by remember(canvas.browser) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessieTextField(text, { text = it }, copy("Type on the page"))
        NessieChipStrip(contentPadding = PaddingValues()) {
            NessieChip(copy("Send text"), onClick = {
                if (text.isNotEmpty()) canvas.send(cardJson("type" to "text", "text" to text))
                text = ""
            })
            listOf("Enter key" to "Enter", "Delete key" to "Backspace", "Tab key" to "Tab").forEach { (label, key) ->
                NessieChip(copy(label), onClick = { canvas.send(cardJson("type" to "key", "key" to key)) })
            }
        }
        NessieText(copy("Your keystrokes are not recorded in chat. After Done, the agent can read pages it has " +
            "access to."), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    }
}

@Composable
private fun BrowserCountdown(session: PageSession, expiresAt: String, keep: () -> Unit) {
    val copy = session.copy
    val expires = parseTime(expiresAt)?.time ?: return
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(expiresAt) {
        while (true) {
            now = System.currentTimeMillis()
            delay(1000)
        }
    }
    val left = ((expires - now + 999) / 1000).coerceAtLeast(0)
    if (left > 60) return
    Row(verticalAlignment = Alignment.CenterVertically) {
        val clock = "${left / 60}:${(left % 60).toString().padStart(2, '0')}"
        NessieText(copy("Closes in %@.", clock), Modifier.weight(1f))
        NessieButton(copy("Continue"), keep, size = NessieButtonSize.Compact)
    }
}
