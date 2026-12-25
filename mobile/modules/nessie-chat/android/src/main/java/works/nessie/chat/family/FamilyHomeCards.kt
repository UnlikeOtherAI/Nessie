package works.nessie.chat

import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import java.util.Date
import java.util.Locale
import works.nessie.family.ui.*
import works.nessie.ui.NessieActions
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLoadPhase
import works.nessie.ui.NessieMenuItem

/**
 * Home's cards. Each is its own view over what `FamilyHomeState` read for it, so a card that is
 * still reading, or failed, never holds up the others.
 */
@Composable
internal fun FamilyHomeCardView(
    session: PageSession, state: FamilyHomeState, base: FamilyHomeState.Base, card: FamilyHomeCard,
) {
    val viewer = base.viewer
    val limit = FamilyHome.rowLimit(viewer.presentation)
    when (card) {
        FamilyHomeCard.Ask -> FamilyAskCard(session)
        FamilyHomeCard.ForYou -> FamilyForYouCard(session, state, viewer, limit)
        FamilyHomeCard.ChildHelpers -> FamilyChildHelpersCard(session, state)
        FamilyHomeCard.Jobs -> state.toDo?.let { FamilyJobsCard(session, it, viewer, limit) }
        FamilyHomeCard.Today -> FamilyTodayCard(session, state, viewer, limit)
        FamilyHomeCard.HelperReplies -> FamilyHelperRepliesCard(session, state, viewer)
        FamilyHomeCard.Shopping -> state.shopping?.let {
            FamilyHomeListCard(session, it, FamilyListKind.Shopping, viewer)
        }
        FamilyHomeCard.ToDo -> state.toDo?.let { FamilyHomeListCard(session, it, FamilyListKind.ToDo, viewer) }
        FamilyHomeCard.Children -> FamilyChildrenCard(session, state, base.colours)
        FamilyHomeCard.AddShopping -> state.shopping?.let { FamilyAddShoppingCard(session, it) }
    }
}

/** "2 hours ago", "yesterday": when something happened, as the reader's language says it. */
internal fun familyAgo(then: Date, now: Date, locale: Locale): String {
    val formatter = RelativeDateTimeFormatter.getInstance(ULocale.forLocale(locale))
    val seconds = (now.time - then.time) / 1000
    fun last(amount: Long, unit: RelativeDateTimeFormatter.RelativeUnit) =
        formatter.format(amount.toDouble(), RelativeDateTimeFormatter.Direction.LAST, unit)
    return when {
        seconds < 60 -> formatter.format(
            RelativeDateTimeFormatter.Direction.PLAIN, RelativeDateTimeFormatter.AbsoluteUnit.NOW)
        seconds < 3_600 -> last(seconds / 60, RelativeDateTimeFormatter.RelativeUnit.MINUTES)
        seconds < 86_400 -> last(seconds / 3_600, RelativeDateTimeFormatter.RelativeUnit.HOURS)
        seconds < 2 * 86_400 -> formatter.format(
            RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.AbsoluteUnit.DAY)
        else -> last(seconds / 86_400, RelativeDateTimeFormatter.RelativeUnit.DAYS)
    }
}

/**
 * Ask Nessie: one field. What is asked is said in the person's own chat with their Nessie, a photo
 * with it when they add one, and that chat opens with the answer arriving. An empty field offers the
 * microphone where the send button will be.
 */
@Composable
private fun FamilyAskCard(session: PageSession) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var photo by remember { mutableStateOf<Uri?>(null) }
    /** The camera's own file, which is ours to remove. */
    var taken by remember { mutableStateOf<CameraPhoto?>(null) }
    var choosing by remember { mutableStateOf(false) }
    var cameraRefused by remember { mutableStateOf(false) }

    fun attach(uri: Uri?, own: CameraPhoto? = null) {
        taken?.close()
        taken = own
        photo = uri
    }
    DisposableEffect(Unit) { onDispose { taken?.close() } }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) attach(uri)
    }
    val camera = rememberCameraShot { outcome ->
        cameraRefused = outcome == CameraOutcome.Refused
        if (outcome is CameraOutcome.Taken) attach(outcome.photo.uri, outcome.photo)
    }
    val dictation = rememberDictationControl(session) { words ->
        text = listOf(text.trim(), words.trim()).filter(String::isNotEmpty).joinToString(" ")
    }
    fun pick() = picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))

    fun ask() {
        val asked = text.trim()
        val sent = photo
        if (busy || (asked.isEmpty() && sent == null)) return
        busy = true
        failed = false
        scope.launch {
            val channel = familyOptional {
                val channel = session.familyAssistantChat()
                val thread = channel.text("defaultThreadId")
                check(channel.id.isNotEmpty() && thread.isNotEmpty())
                val attachments = listOfNotNull(sent?.let { session.uploadPicture(context, it).id })
                session.familySay(asked.ifEmpty { session.fam("home.ask.photoLine") }, thread, attachments)
                channel.id
            }
            busy = false
            if (channel == null) {
                failed = true
            } else {
                text = ""
                attach(null)
                session.open(FamilyPaths.conversation(channel))
            }
        }
    }

    val ready = !busy && (text.isNotBlank() || photo != null)
    Column(Modifier.testTag("family.home.ask"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FamField(
            text, { text = it }, session.fam("home.ask.placeholder"), label = session.fam("home.ask.label"),
            icon = NessieIconName.Sparkles, action = ImeAction.Send, onSubmit = ::ask,
        ) {
            FamRoundButton(
                NessieIconName.Camera, session.fam("home.ask.photo"),
                { if (camera == null) pick() else choosing = true },
                enabled = !busy,
            )
            if (dictation != null && (dictation.active || !(busy || ready))) {
                listOfNotNull(dictation.cancel, dictation.action).forEach {
                    FamRoundButton(it.icon, it.label, it.onClick, enabled = it.enabled && !busy)
                }
            } else if (busy || ready) {
                FamRoundButton(
                    NessieIconName.ArrowUp, session.fam("home.ask.button"), ::ask, tone = FamRoundTone.Action,
                    enabled = ready)
            }
        }
        if (photo != null) {
            FamilyBeside(Modifier.padding(horizontal = FamSpace.pad)) {
                FamText(
                    session.fam("home.ask.photoAdded", "name" to session.fam("home.ask.photo")), FamType.Note,
                    colour = LocalFamPalette.current.inkMuted, maxLines = 1)
                FamLink(session.fam("home.ask.photoRemove"), { attach(null) })
            }
        }
        dictation?.let { DictationFeedback(it, session.copy) }
        if (cameraRefused) FamilyRefusal(session.fam("native.camera.denied"))
        if (failed) FamilyRefusal(session.fam("home.ask.failed"))
    }
    NessieActions(session.fam("home.ask.photo"), choosing, { choosing = false }, listOf(
        NessieMenuItem(session.fam("native.camera.take"), NessieIconName.Camera) {
            choosing = false
            camera?.invoke()
        },
        NessieMenuItem(session.fam("home.ask.photo"), NessieIconName.Image) {
            choosing = false
            pick()
        },
    ))
}

/** One tile of a child's Home: a helper, or the child's own Nessie. */
private class FamilyDoorTile(val id: String, val name: String, val job: String, val key: String?, val open: () -> Unit)

/**
 * A child's helpers, each a tile one tap from its chat, and Nessie for anything else. Outside the
 * hours a parent set the tiles stay and say when helpers are back.
 */
@Composable
private fun FamilyChildHelpersCard(session: PageSession, state: FamilyHomeState) {
    val scope = rememberCoroutineScope()
    // A young child's tile is the portrait and the name alone.
    val hasJobs = LocalFamView.current != FamView.Young
    var opening by remember { mutableStateOf<String?>(null) }
    var refusal by remember { mutableStateOf<String?>(null) }

    fun start(name: String, find: suspend () -> String) {
        if (opening != null) return
        opening = name
        refusal = null
        scope.launch {
            val channel = familyOptional { find() }.orEmpty()
            opening = null
            if (channel.isEmpty()) refusal = session.fam("home.childHelpers.failed", "name" to name)
            else session.open(FamilyPaths.conversation(channel))
        }
    }

    val nessie = session.fam("chat.nessie")
    FamSection(session.fam("home.childHelpers.title"), Modifier.testTag("family.home.helpers")) {
        state.asleep?.let {
            FamNotice(it, Modifier.padding(bottom = 6.dp), icon = NessieIconName.Moon, tone = FamNoticeTone.Info)
        }
        FamilyLoad(session, state.doors, retry = { scope.launch { state.readDoors() } }) { doors ->
            val tiles = doors.map { door ->
                FamilyDoorTile(door.helper.id, door.helper.name, session.helperJob(door.helper), door.helper.key) {
                    val channel = door.channel
                    if (channel != null) session.open(FamilyPaths.conversation(channel))
                    else start(door.helper.name) { session.familyHelperChat(door.helper.id) }
                }
            } + FamilyDoorTile("nessie", nessie, session.fam("home.childHelpers.nessie"), "nessie") {
                start(nessie) { session.familyAssistantChat().id }
            }
            FamHelperGrid(tiles, Modifier.alpha(if (state.asleep == null) 1f else 0.6f)) { tile ->
                FamHelperTile(
                    tile.name, familyHelperPortrait(tile.key), tile.open, job = tile.job.takeIf { hasJobs })
            }
        }
        refusal?.let { FamilyRefusal(it) }
    }
}

/**
 * From your helpers: the newest thing each helper said, one row a chat. A parent in a family with
 * no helper yet is offered one.
 */
@Composable
private fun FamilyHelperRepliesCard(session: PageSession, state: FamilyHomeState, viewer: FamilyViewer) {
    val replies = (state.replies as? NessieLoadPhase.Loaded)?.value ?: return
    if (replies.isEmpty() && !(state.noHelpers && viewer.parent)) return
    FamSection(session.fam("home.helpers.title"), Modifier.testTag("family.home.replies")) {
        FamRows(replies) { reply ->
            FamRow(
                reply.helper.name, line = reply.text,
                onClick = { session.open(FamilyPaths.conversation(reply.channel)) },
                mark = { FamilyHelperAvatar(reply.helper.name, reply.helper.key) },
            )
        }
        if (replies.isEmpty()) {
            FamLink(session.fam("home.helpers.none"), { session.open(FamilyPaths.HELPERS + "?tab=add") })
        }
    }
}

/**
 * Children: a row a child with today's jobs and how their chats with helpers went. Only parents see
 * it.
 */
@Composable
private fun FamilyChildrenCard(session: PageSession, state: FamilyHomeState, colours: Map<String, FamPersonColour>) {
    val children = (state.children as? NessieLoadPhase.Loaded)?.value?.takeIf { it.isNotEmpty() } ?: return
    val palette = LocalFamPalette.current
    val jobs = state.toDo
    FamSection(
        session.fam("home.children.title"), Modifier.testTag("family.home.children"),
        trailing = { FamText(session.fam("home.children.onlyParents"), FamType.Note, colour = palette.inkMuted) },
    ) {
        FamRows(children) { child ->
            val member = child.member
            val (done, total) = if (jobs == null) 0 to 0
                else FamilyHomeItems.jobs(jobs.open, jobs.ticked, member.userId, Date())
            FamRow(
                member.firstName, line = child.line, lines = 2,
                mark = { FamilyDisc(session, member.userId, member.name, colours[member.userId]) },
                trailing = {
                    FamilyBeside {
                        if (total > 0) {
                            FamText(
                                session.fam("home.children.jobs", "done" to done, "total" to total), FamType.Note,
                                colour = palette.inkMuted)
                        }
                        val label = session.fam("home.children.readNamed", "name" to member.firstName)
                        FamButton(
                            session.fam("home.children.read"), { session.open(FamilyPaths.child(member.userId)) },
                            Modifier.semantics { contentDescription = label }, tone = FamButtonTone.Quiet,
                            isCompact = true)
                    }
                },
            )
        }
    }
}
