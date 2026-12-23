package works.nessie.chat

import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date
import java.util.Locale
import works.nessie.ui.NessieAttachmentPill
import works.nessie.ui.NessieAvatarSize
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonSize
import works.nessie.ui.NessieButtonVariant
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieErrorState
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconButton
import works.nessie.ui.NessieIconButtonVariant
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLink
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieLoadPhase
import works.nessie.ui.NessieLoadState
import works.nessie.ui.NessieNotice
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessiePressable
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieRowLayout
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieStateLayout
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextField
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieTone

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
        FamilyHomeCard.ChildHelpers ->
            FamilyChildHelpersCard(session, state, young = viewer.presentation == FamilyPresentation.Young)
        FamilyHomeCard.Jobs -> state.toDo?.let { FamilyJobsCard(session, it, viewer, limit) }
        FamilyHomeCard.Today -> FamilyTodayCard(session, state, viewer, limit)
        FamilyHomeCard.HelperReplies -> FamilyHelperRepliesCard(session, state)
        FamilyHomeCard.Shopping -> state.shopping?.let { list ->
            base.lists.firstOrNull { it.kind == FamilyListKind.Shopping }?.let { FamilyHomeListCard(session, list, it, viewer) }
        }
        FamilyHomeCard.ToDo -> state.toDo?.let { list ->
            base.lists.firstOrNull { it.kind == FamilyListKind.ToDo }?.let { FamilyHomeListCard(session, list, it, viewer) }
        }
        FamilyHomeCard.Children -> FamilyChildrenCard(session, state)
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
 * with it when they add one, and that chat opens with the answer arriving.
 */
@Composable
private fun FamilyAskCard(session: PageSession) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var photo by remember { mutableStateOf<Uri?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) photo = uri
    }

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
                photo = null
                session.open(FamilyPaths.conversation(channel))
            }
        }
    }

    NessieSection(Modifier.testTag("family.home.ask")) {
        NessieRowLayout(
            leading = { FamilyNessieAvatar(session, NessieAvatarSize.Sm) },
            trailing = {
                NessieIconButton(
                    NessieIconName.ArrowUp, session.fam("home.ask.button"), ::ask,
                    variant = NessieIconButtonVariant.Filled, size = NessieButtonSize.Compact,
                    enabled = !busy && (text.isNotBlank() || photo != null),
                )
            },
        ) {
            NessieTextField(text, { text = it }, session.fam("home.ask.placeholder"), onSubmit = ::ask)
        }
        NessiePageMargin {
            if (photo != null) {
                NessieAttachmentPill(
                    session.fam("home.ask.photoAdded", "name" to session.fam("home.ask.photo")),
                    icon = NessieIconName.Image, onRemove = { photo = null },
                )
            } else {
                NessieButton(
                    session.fam("home.ask.photo"),
                    onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    icon = NessieIconName.Camera, variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                )
            }
        }
    }
    if (failed) FamilyRefusalLine(session.fam("home.ask.failed"))
}

/**
 * For you: what waits on this person and nothing else. That parents set rules for helpers, the
 * setup steps still to do, and each unread alert with its one action. With nothing waiting the
 * card is not there.
 */
@Composable
private fun FamilyForYouCard(session: PageSession, state: FamilyHomeState, viewer: FamilyViewer, limit: Int) {
    val scope = rememberCoroutineScope()
    var all by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    val alerts = state.alerts
    val waiting = (alerts as? NessieLoadPhase.Loaded)?.value.orEmpty().filter { it.text("readAt").isEmpty() }
    val failed = alerts is NessieLoadPhase.Failed
    val fixed = (if (state.setupWaiting) 1 else 0) + (if (state.rulesNotice) 1 else 0)

    /** A family has jobs, not assigned work: its own words for the two alerts about them. */
    fun describe(alert: JSONObject): String = when {
        alert.text("kind") == "task_assigned" -> alert.text("actorDisplayName").let { name ->
            if (name.isEmpty()) session.fam("home.forYou.job") else session.fam("home.forYou.jobFrom", "name" to name)
        }
        alert.text("kind") == "task_due" && alert.text("taskId").isNotEmpty() -> session.fam("home.forYou.jobDue")
        else -> alertTitle(alert, session.copy)
    }

    fun open(alert: JSONObject) {
        refusal = null
        scope.launch {
            val read = familyTry {
                session.post("/api/v1/messaging/alerts/read", JSONObject().put("ids", JSONArray(listOf(alert.id))))
            }
            if (read) {
                (state.alerts as? NessieLoadPhase.Loaded)?.let { loaded ->
                    state.alerts = NessieLoadPhase.Loaded(loaded.value.filter { it.id != alert.id })
                }
                session.emit("changed")
            } else {
                refusal = session.fam("home.forYou.readFailed")
            }
        }
        alertDestination(alert)?.let(FamilyAddresses::family)?.let(session::open)
    }

    fun dismissRules() {
        state.rulesNotice = false
        scope.launch {
            val known = familyOptional { session.familySettings("person.dismissedNotices") }
                ?.get("person.dismissedNotices")?.strings("notices").orEmpty().filter { it != FamilyHome.RULES_NOTICE }
            familyTry {
                session.familyWriteSetting("person.dismissedNotices",
                    JSONObject().put("notices", JSONArray((known + FamilyHome.RULES_NOTICE).takeLast(32))))
            }
        }
    }

    if (state.rulesNotice) {
        NessiePageMargin {
            NessieNotice(session.fam("home.rules.line"), tone = NessieTone.Info) {
                NessieButton(session.fam("home.rules.dismiss"), ::dismissRules, size = NessieButtonSize.Compact)
            }
        }
    }
    if (state.setupWaiting) {
        NessiePageMargin {
            NessieNotice(session.fam("home.forYou.setup"), tone = NessieTone.Info) {
                NessieButton(
                    session.fam("home.forYou.finish"), onClick = { session.open(FamilyPaths.SETUP) },
                    variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
                )
            }
        }
    }
    if (failed || waiting.isNotEmpty()) {
        val shown = if (all) waiting else waiting.take(maxOf(1, limit - fixed))
        val now = remember(waiting) { Date() }
        NessieSection(Modifier.testTag("family.home.forYou"), title = session.fam("home.forYou.title")) {
            if (failed) {
                NessieErrorState(session.fam("home.card.failed"), layout = NessieStateLayout.Inline) {
                    scope.launch { state.readForYou(viewer) }
                }
            }
            shown.forEach { alert ->
                key(alert.id) {
                    NessieListRow(
                        describe(alert),
                        subtitle = FamilyDay.instant(alert.text("createdAt"))?.let { familyAgo(it, now, session.copy.locale) },
                        leading = NessieRowLeading.Dot(NessieTone.Accent), accessory = NessieRowAccessory.Chevron,
                        titleLines = 3, onClick = { open(alert) },
                    )
                }
            }
            if (waiting.size > shown.size) {
                NessiePageMargin {
                    NessieLink(session.famCount("home.forYou.more", waiting.size - shown.size), onClick = { all = true })
                }
            }
        }
    }
    refusal?.let { FamilyRefusalLine(it) }
}

/** A helper's door on a child's Home: the portrait large, the whole row one target. */
@Composable
private fun FamilyDoorRow(
    name: String, job: String, young: Boolean, enabled: Boolean, portrait: @Composable (NessieAvatarSize) -> Unit,
    open: () -> Unit,
) {
    NessiePressable(open, enabled = enabled, label = name) {
        NessieRowLayout(
            leading = { portrait(if (young) NessieAvatarSize.Xl else NessieAvatarSize.Lg) },
            trailing = { NessieIcon(NessieIconName.ChevronRight, color = NessieColorRole.InkSubtle) },
        ) {
            NessieText(name, role = NessieTextRole.BodyStrong)
            if (job.isNotEmpty()) NessieText(job, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        }
    }
}

/** A child's helpers, each one tap from its chat, and Nessie for anything else. */
@Composable
private fun FamilyChildHelpersCard(session: PageSession, state: FamilyHomeState, young: Boolean) {
    val scope = rememberCoroutineScope()
    var opening by remember { mutableStateOf<String?>(null) }
    var refusal by remember { mutableStateOf<String?>(null) }

    fun start(name: String, find: suspend () -> String) {
        opening = name
        refusal = null
        scope.launch {
            val channel = familyOptional { find() }.orEmpty()
            opening = null
            if (channel.isEmpty()) refusal = session.fam("home.childHelpers.failed", "name" to name)
            else session.open(FamilyPaths.conversation(channel))
        }
    }

    NessieSection(
        Modifier.testTag("family.home.helpers"), title = session.fam("home.childHelpers.title"), footer = state.asleep,
    ) {
        NessieLoadState(state.doors, onRetry = { scope.launch { state.readDoors() } }) { doors ->
            doors.forEach { door ->
                key(door.helper.id) {
                    FamilyDoorRow(
                        door.helper.name, session.helperJob(door.helper), young, enabled = opening == null,
                        portrait = { FamilyHelperAvatar(door.helper.name, door.helper.key, it) },
                    ) {
                        val channel = door.channel
                        if (channel != null) session.open(FamilyPaths.conversation(channel))
                        else start(door.helper.name) { session.familyHelperChat(door.helper.id) }
                    }
                }
            }
            FamilyDoorRow(
                session.fam("chat.nessie"), session.fam("home.childHelpers.nessie"), young, enabled = opening == null,
                portrait = { FamilyNessieAvatar(session, it) },
            ) { start(session.fam("chat.nessie")) { session.familyAssistantChat().id } }
        }
    }
    refusal?.let { FamilyRefusalLine(it) }
}

/**
 * From your helpers: the newest thing each helper said, one row a chat. A family with no helper
 * yet is offered one.
 */
@Composable
private fun FamilyHelperRepliesCard(session: PageSession, state: FamilyHomeState) {
    val replies = (state.replies as? NessieLoadPhase.Loaded)?.value ?: return
    if (replies.isEmpty() && !state.noHelpers) return
    NessieSection(Modifier.testTag("family.home.replies"), title = session.fam("home.helpers.title")) {
        replies.forEach { reply ->
            key(reply.channel) {
                NessieListRow(
                    reply.helper.name, subtitle = reply.text,
                    leading = familyHelperLeading(reply.helper.name, reply.helper.key),
                    accessory = NessieRowAccessory.Chevron, titleLines = 1, subtitleLines = 2,
                    onClick = { session.open(FamilyPaths.conversation(reply.channel)) },
                )
            }
        }
        if (replies.isEmpty()) {
            NessieListRow(
                session.fam("home.helpers.none"), leading = NessieRowLeading.Icon(NessieIconName.Sparkles, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron, titleLines = 3,
                onClick = { session.open(FamilyPaths.HELPERS + "?tab=add") },
            )
        }
    }
}

/** Children: a row a child with how their chats with helpers went today. Only parents see it. */
@Composable
private fun FamilyChildrenCard(session: PageSession, state: FamilyHomeState) {
    val children = (state.children as? NessieLoadPhase.Loaded)?.value?.takeIf { it.isNotEmpty() } ?: return
    NessieSection(
        Modifier.testTag("family.home.children"), title = session.fam("home.children.title"),
        footer = session.fam("home.children.onlyParents"),
    ) {
        children.forEach { child ->
            key(child.member.id) {
                NessieListRow(
                    child.member.firstName, subtitle = child.line, leading = NessieRowLeading.Avatar(child.member.name),
                    accessory = NessieRowAccessory.Chevron,
                    accessibilityLabel = familyDetails(
                        session.fam("home.children.readNamed", "name" to child.member.firstName), child.line),
                    onClick = { session.open(FamilyPaths.child(child.member.userId)) },
                )
            }
        }
    }
}
