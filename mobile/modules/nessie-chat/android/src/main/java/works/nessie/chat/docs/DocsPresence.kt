package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*
import java.time.Instant
import java.util.UUID
import kotlin.random.Random

/** Somebody else on the open document, and where. The same rules live in ios/Docs/DocsPresence.swift. */
internal data class DocsPeer(
    /** One row per person or agent, however many screens they have open. */
    val id: String,
    val name: String,
    val isAgent: Boolean,
    val mode: String,
    val heading: String,
    val seen: Long,
    /** Their colour on the web and here, for the marks they leave on the content. */
    val color: String = "",
    /** In a spreadsheet: what they have selected, and what they are typing. */
    val cells: DocsPeerCells? = null,
) {
    val writes: Boolean get() = mode == "editing" || mode == "writing"

    fun location(session: PageSession): String {
        if (mode == "idle") return session.docs("presence.idle")
        val known = if (mode in setOf("viewing", "editing", "reading", "writing")) mode else "viewing"
        if (heading.isEmpty()) return session.docs("presence.$known")
        return session.docs("presence.${known}Section", "heading" to heading)
    }
}

internal data class DocsPeerCells(val sheet: Int, val range: NessieSheetRange, val draft: String?) {
    companion object {
        fun of(data: JSONObject): DocsPeerCells? {
            val anchor = data.obj("location").obj("anchor")
            if (anchor.text("kind") != "cells") return null
            val range = docsSheetRange(anchor.obj("selection")) ?: return null
            val draft = data.obj("detail").obj("draft").text("text").ifEmpty { null }
            return DocsPeerCells(anchor.optInt("sheet"), range, draft)
        }
    }
}

/** What an open page says about where its reader is, when that is more than "in the document". */
internal class DocsPresencePlace(val surface: String, val anchor: JSONObject?, val detail: JSONObject?)

/** Holds one document's live lane: says where this person is, and keeps who else is there. Nothing is stored. */
internal class DocsPresence(
    private val session: PageSession, private val pageId: String, private val surface: String = "document",
) {
    var peers by mutableStateOf(emptyList<DocsPeer>())
        private set

    private val clientId = UUID.randomUUID().toString()
    private val screens = mutableMapOf<String, DocsPeer>()
    private var mode = "viewing"
    private val path = "/api/v1/knowledge/pages/${segment(pageId)}"

    /** Called when somebody who was writing leaves or stops: what they saved can be read now. */
    var writerDone: () -> Unit = {}

    /** A page that is not a text says where its reader is, and hears its own events on the same lane. */
    var place: (() -> DocsPresencePlace)? = null
    var connected: () -> Unit = {}
    var heard: (String, JSONObject) -> Unit = { _, _ -> }
    private var lane: CoroutineScope? = null
    private var moving: Job? = null

    /** Whether the lane was open before. */
    private var hasOpened = false

    suspend fun run(scope: CoroutineScope, editing: Boolean) {
        lane = scope
        mode = if (editing) "editing" else "viewing"
        scope.launch { listen(this) }
        announce("join")
        try {
            while (scope.isActive) {
                delay(10_000)
                val now = System.currentTimeMillis()
                if (screens.values.removeAll { now - it.seen >= 30_000 }) publish()
                announce("heartbeat")
            }
        } finally {
            lane = null
            screens.clear()
            publish()
            withContext(NonCancellable) { leave() }
        }
    }

    /** The person started or stopped editing. */
    suspend fun became(editing: Boolean) {
        val next = if (editing) "editing" else "viewing"
        if (next == mode) return
        mode = next
        announce("move")
    }

    /** The person went somewhere else in the page. Several moves in a quarter of a second are said once. */
    fun moved() {
        if (moving?.isActive == true) return
        moving = lane?.launch {
            delay(250)
            moving = null
            announce("move")
        }
    }

    private suspend fun listen(scope: CoroutineScope) {
        var backoff = 1_000L
        while (scope.isActive && session.active()) {
            // Everybody announces themselves again to a lane that has just opened.
            screens.clear()
            publish()
            val began = System.currentTimeMillis()
            try {
                session.events("$path/live?clientId=${segment(clientId)}").collect {
                    receive(scope, it.name, JSONObject(it.data))
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: PageFailure) {
                if (error.accessLost) return
            } catch (_: Exception) {
                // A dropped lane is opened again below.
            }
            backoff = if (System.currentTimeMillis() - began > 10_000) 1_000L else minOf(backoff * 2, 15_000L)
            delay(backoff)
        }
    }

    private fun receive(scope: CoroutineScope, name: String, data: JSONObject) {
        when (name) {
            STREAM_CONNECTED -> {
                // What was saved while the lane was closed was not said on it, so it can be read now as well.
                if (hasOpened) writerDone()
                hasOpened = true
                connected()
            }
            "collab.presence" -> {
                val who = data.obj("participant")
                val key = who.text("type") + ":" + who.text("id")
                val screen = data.text("clientId")
                val location = data.obj("location")
                if (screen == clientId || location.text("resourceId") != pageId) return
                if (key == "user:" + session.route.user) return
                val peer = DocsPeer(
                    key, who.text("displayName").ifEmpty { session.docs("activity.someone") },
                    who.text("type") == "agent", location.text("mode"), location.obj("anchor").text("headingText"),
                    System.currentTimeMillis(), who.text("color"), DocsPeerCells.of(data),
                )
                val stopped = screens[screen]?.writes == true && !peer.writes
                screens[screen] = peer
                publish()
                if (stopped) writerDone()
            }
            "collab.presence.leave" -> {
                val screen = data.text("clientId")
                val gone = screens[screen]?.takeIf { it.id == data.text("participantKey") } ?: return
                screens.remove(screen)
                publish()
                if (gone.writes) writerDone()
            }
            // Saved by an agent or on another screen, without a writer who leaves.
            "package.changed", "file.changed" -> writerDone()
            "collab.presence.request" -> if (data.text("fromClientId") != clientId) {
                scope.launch {
                    // Spread out, so screens on one page do not all answer at once.
                    delay(Random.nextLong(500))
                    announce("reannounce")
                }
            }
            else -> heard(name, data)
        }
    }

    private fun publish() {
        val next = screens.values.groupBy { it.id }.values
            .map { same -> same.maxBy { it.seen } }
            .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })
        if (next != peers) peers = next
    }

    /** A lost frame is replaced by the next one, so a failure costs nothing. */
    private suspend fun announce(reason: String) {
        if (!session.active()) return
        val here = place?.invoke()
        val location = JSONObject().put("surface", here?.surface ?: surface).put("resourceId", pageId)
            .put("mode", mode).put("anchor", here?.anchor ?: JSONObject.NULL)
        val frame = JSONObject().put("clientId", clientId).put("reason", reason).put("location", location)
            .put("ts", Instant.now().toString())
        here?.detail?.let { frame.put("detail", it) }
        try {
            session.exchange("$path/presence", "POST", JSONObject().put("frame", frame))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            android.util.Log.w("Docs", "presence was not sent", error)
        }
    }

    private suspend fun leave() {
        if (!session.active()) return
        try {
            session.exchange("$path/presence?clientId=${segment(clientId)}", "DELETE")
        } catch (error: Exception) {
            android.util.Log.w("Docs", "presence was not withdrawn", error)
        }
    }
}

/** The presence of one document for as long as its screen is in front. */
@Composable
internal fun rememberDocsPresence(
    session: PageSession, pageId: String, editing: Boolean, surface: String = "document", writerDone: () -> Unit,
): DocsPresence {
    val presence = remember(pageId) { DocsPresence(session, pageId, surface) }
    val done by rememberUpdatedState(writerDone)
    presence.writerDone = { done() }
    val visible = pageCanAcknowledge()
    LaunchedEffect(presence, visible) {
        if (visible) presence.run(this, editing)
    }
    LaunchedEffect(presence, editing) { presence.became(editing) }
    return presence
}

/** Who else is on the document. Nothing is shown while nobody is. */
@Composable
internal fun DocsPresenceSection(session: PageSession, peers: List<DocsPeer>) {
    if (peers.isEmpty()) return
    NessieSection(title = session.docs("presence.title")) {
        peers.forEach { peer ->
            NessieListRow(
                peer.name, subtitle = peer.location(session),
                leading = NessieRowLeading.Icon(
                    if (peer.isAgent) NessieIconName.Bot else NessieIconName.Person,
                    if (peer.writes) NessieTone.Warning else NessieTone.Info,
                ),
            )
        }
    }
}
