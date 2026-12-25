package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.family.ui.FamButton
import works.nessie.family.ui.FamDisc
import works.nessie.family.ui.FamDiscSize
import works.nessie.family.ui.FamFailed
import works.nessie.family.ui.FamHeader
import works.nessie.family.ui.FamPage
import works.nessie.family.ui.FamPerson
import works.nessie.family.ui.FamPersonColour
import works.nessie.family.ui.FamQuiet
import works.nessie.family.ui.FamSpace
import works.nessie.family.ui.FamWaiting
import works.nessie.ui.NessieBarAction
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLoadPhase
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessieMoreButton
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieToast
import works.nessie.ui.NessieTopBar

/** The one thing a screen's header is for: in words on a section's first screen, an icon in a bar. */
internal class FamilyHeaderAction(
    val title: String, val icon: NessieIconName = NessieIconName.Plus, val tag: String = "",
    val enabled: Boolean = true, val onClick: () -> Unit,
)

/**
 * Every scrolling family screen: the design system's page under its own header on a section's first
 * screen, and under a bar with the way back when it was opened from another one. What stands on it
 * keeps the page's margin with `FamilyStack`, as the shared components do themselves. `more` stands
 * behind the header's own menu, and `mark` at its end instead of an action. Kept in step with
 * `ios/Family/FamilyScreen.swift`.
 */
@Composable
internal fun FamilyScreen(
    session: PageSession, title: String, modifier: Modifier = Modifier, eyebrow: String? = null, note: String? = null,
    isWide: Boolean = false, spacing: Dp = FamSpace.section, onRefresh: (suspend () -> Unit)? = null,
    action: FamilyHeaderAction? = null, more: List<NessieMenuItem> = emptyList(),
    mark: (@Composable () -> Unit)? = null, toast: NessieToast? = null,
    onDismissToast: () -> Unit = {}, content: @Composable ColumnScope.() -> Unit,
) {
    val isPushed = familyPushed()
    val bar = @Composable {
        NessieTopBar(
            title, leading = familyLeading(session),
            actions = listOfNotNull(action?.let {
                NessieBarAction(it.icon, it.title, enabled = it.enabled, onClick = it.onClick)
            }),
            overflow = if (more.isEmpty()) emptyList() else listOf(more),
        )
    }
    FamPage(
        modifier, isWide, spacing = FamSpace.pad, onRefresh = onRefresh, bar = if (isPushed) bar else null,
        toast = toast, onDismissToast = onDismissToast,
    ) {
        if (!isPushed) {
            NessiePageMargin {
                FamHeader(title, eyebrow = eyebrow) {
                    mark?.invoke()
                    if (more.isNotEmpty()) NessieMoreButton(listOf(more))
                    if (action != null) {
                        FamButton(
                            action.title, action.onClick, Modifier.testTag(action.tag), icon = action.icon,
                            enabled = action.enabled,
                        )
                    }
                }
            }
        }
        if (!note.isNullOrEmpty()) NessiePageMargin { FamQuiet(note) }
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(spacing), content = content)
    }
}

/** Several things at the page's margin, a step apart. */
@Composable
internal fun FamilyStack(
    modifier: Modifier = Modifier, spacing: Dp = FamSpace.inner, content: @Composable ColumnScope.() -> Unit,
) = NessiePageMargin(modifier) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(spacing), content = content)
}

/** Buttons and words beside each other. */
@Composable
internal fun FamilyBeside(modifier: Modifier = Modifier, content: @Composable () -> Unit) = Row(
    modifier, horizontalArrangement = Arrangement.spacedBy(FamSpace.small),
    verticalAlignment = Alignment.CenterVertically,
) { content() }

/** A read's state on a family screen: the wait, the refusal with a way to try again, or what came. */
@Composable
internal fun <Value> FamilyLoad(
    session: PageSession, phase: NessieLoadPhase<Value>, rows: Int = 3, retry: (() -> Unit)? = null,
    content: @Composable (Value) -> Unit,
) {
    when (phase) {
        is NessieLoadPhase.Loading -> FamWaiting(session.copy("Loading…"), rows = rows)
        is NessieLoadPhase.Failed ->
            FamFailed(phase.message, retryLabel = session.copy("Try again"), retry = retry)
        is NessieLoadPhase.Loaded -> content(phase.value)
    }
}

/** The same for a page's own read; `failure` says what could not be read. */
@Composable
internal fun <Value> FamilyLoad(
    session: PageSession, read: Read<Value>, failure: String, rows: Int = 3, retry: (() -> Unit)? = null,
    content: @Composable (Value) -> Unit,
) {
    val value = read.value
    FamilyLoad(
        session,
        when {
            value != null -> NessieLoadPhase.Loaded(value)
            read.failed -> NessieLoadPhase.Failed(failure)
            else -> NessieLoadPhase.Loading
        },
        rows, retry, content,
    )
}

/**
 * A read that is never kept past its screen: the Safe, a child's own chats and the plan. It goes to
 * the server each time, and what was shown goes when the person may no longer see it.
 */
@Composable
internal fun <T> familyUncachedRead(key: Any, version: Int, load: suspend () -> T): Read<T> {
    var state by remember(key) { mutableStateOf(Read<T>()) }
    LaunchedEffect(key, version, LocalGrantRevision.current) {
        state = state.copy(loading = true, failed = false)
        state = try {
            Read(withContext(PageReadMode(forceNetwork = true)) { load() }, loading = false)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Read(if (error.accessLost) null else state.value, loading = false, failed = true)
        }
    }
    return state
}

/**
 * Everybody of the family in one colour each, on every screen: the one they chose, or their turn
 * among the rest in the order of their ids (`useFamilyColours` on the web).
 */
internal object FamilyColours {
    fun of(users: List<JSONObject>): Map<String, FamPersonColour> {
        val people = users.map { user ->
            user.text("userId").ifEmpty { user.id } to FamPersonColour.named(user.text("colour"))
        }.sortedBy { it.first }
        val chosen = people.mapNotNull { it.second }.toSet()
        val turns = FamPersonColour.turns.filter { it !in chosen }.ifEmpty { FamPersonColour.turns }
        var next = 0
        return people.associate { (id, own) -> id to (own ?: turns[next++ % turns.size]) }
    }

    /** The same by the name each person is shown under, for the shared components. */
    fun byName(users: List<JSONObject>): Map<String, FamPersonColour> {
        val colours = of(users)
        return users.asReversed().mapNotNull { user ->
            colours[user.text("userId").ifEmpty { user.id }]?.let { user.text("displayName") to it }
        }.toMap()
    }
}

/** Everybody a list, a chat or a picture can name, with the colour each chose. */
internal suspend fun PageSession.familyUsers(): List<JSONObject> = projRows("/api/v1/tasks/assignees")

/** The picture the family sees of a person; null when they have none, which is drawn as their letter. */
@Composable
internal fun familyPicture(session: PageSession, userId: String): Painter? {
    val stored = produceState("", userId) {
        if (userId.isNotEmpty()) {
            value = familyOptional { session.avatar("/api/v1/identity/users/${segment(userId)}/avatar") }.orEmpty()
        }
    }.value
    return menuPicture(stored)
}

/** A person of the family, with their picture once it has been read. */
@Composable
internal fun FamilyDisc(
    session: PageSession, userId: String, name: String, colour: FamPersonColour?, size: FamDiscSize = FamDiscSize.Large,
) = FamDisc(
    FamPerson(userId, name, colour ?: FamPersonColour.Family, familyPicture(session, userId)), size = size,
)
