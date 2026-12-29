package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** An organisation screen. Pulling down reads everything on it again. */
@Composable
internal fun OrgScreen(
    session: AdminSession,
    title: String,
    refreshes: Boolean = true,
    onBack: () -> Unit = session::back,
    content: @Composable () -> Unit,
) {
    var attempt by remember { mutableIntStateOf(0) }
    val refresh: suspend () -> Unit = { attempt++ }
    AdminScreen(session.page, title, onRefresh = refresh.takeIf { refreshes }, onBack = onBack) {
        key(attempt) {
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) { content() }
        }
    }
}

/** Mounts [content] only once the server says this person administers the organisation. */
@Composable
internal fun OrgGate(session: AdminSession, content: @Composable (JSONObject, () -> Unit) -> Unit) = OrgLoaded(
    session, "/api/v1/identity/organizations/current",
    failure = session.adminText("settings.organization.accessLoadFailed"),
) { answer, reload ->
    val organization = answer.obj("data")
    when (organization.obj("administration").text("status")) {
        "allowed" -> content(organization, reload)
        "unavailable" -> NessieEmptyState(session.adminText("settings.organization.accessCheckFailed"),
            icon = NessieIconName.Lock)
        else -> NessieEmptyState(session.adminText("settings.organization.adminOnlyPage"), icon = NessieIconName.Lock)
    }
}

/**
 * One read of a page: a spinner, then what [content] makes of the answer, or the reason and Retry.
 * [content] gets the whole envelope and a way to read it again without blanking what is on screen.
 */
@Composable
internal fun OrgLoaded(
    session: AdminSession,
    path: String,
    failure: String? = null,
    /** Pages that edit access must lose their controls when a refresh fails. */
    discardOnFailure: Boolean = false,
    /** Milliseconds until the next silent read, for an answer that is still moving. */
    poll: (JSONObject) -> Long? = { null },
    /** Copy for a refusal this page explains itself. */
    refusal: (Throwable) -> String? = { null },
    content: @Composable (JSONObject, () -> Unit) -> Unit,
) {
    var answer by remember(path) { mutableStateOf<JSONObject?>(null) }
    var problem by remember(path) { mutableStateOf<String?>(null) }
    var attempt by remember(path) { mutableIntStateOf(0) }
    LaunchedEffect(path, attempt, LocalGrantRevision.current) {
        problem = null
        while (true) {
            try {
                val value = session.envelope(path)
                answer = value
                problem = null
                delay(poll(value) ?: return@LaunchedEffect)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (discardOnFailure) answer = null
                problem = refusal(error) ?: failure ?: session.orgMessage(error)
                return@LaunchedEffect
            }
        }
    }
    val shown = answer
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        problem?.let { NessieErrorState(it, layout = NessieStateLayout.Inline, onRetry = { attempt++ }) }
        if (shown != null) content(shown) { attempt++ }
        else if (problem == null) NessieSpinner()
    }
}

/** The one write a screen has in flight, and what became of it. */
internal class OrgAction(private val scope: CoroutineScope) {
    var running by mutableStateOf<String?>(null)
        private set
    var state by mutableStateOf(NessieSaveState.Idle)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var failure by mutableStateOf<Exception?>(null)
        private set
    private var again: (() -> Unit)? = null
    private var next: (() -> Unit)? = null

    val busy: Boolean get() = running != null

    fun reset() {
        if (busy) return
        state = NessieSaveState.Idle
        error = null
        failure = null
    }

    fun refuse(message: String) {
        state = NessieSaveState.Failed
        error = message
    }

    fun retry() { again?.invoke() }

    /** While a write runs another is dropped, unless it [queues]: then the latest one follows. */
    fun run(id: String, message: (Exception) -> String, queues: Boolean = false, work: suspend () -> Unit) {
        val whole = { run(id, message, queues, work) }
        if (busy) {
            if (queues) next = whole
            return
        }
        again = whole
        running = id
        state = NessieSaveState.Saving
        error = null
        failure = null
        scope.launch {
            try {
                work()
                state = NessieSaveState.Saved
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (caught: Exception) {
                failure = caught
                state = NessieSaveState.Failed
                error = message(caught)
            } finally {
                running = null
                next.also { next = null }?.invoke()
            }
        }
    }
}

@Composable
internal fun rememberOrgAction(vararg keys: Any?): OrgAction {
    val scope = rememberCoroutineScope()
    return remember(scope, *keys) { OrgAction(scope) }
}

/** A write's refusal, where the control that caused it stands. */
@Composable
internal fun OrgProblem(session: AdminSession, action: OrgAction, retries: Boolean = false) {
    val error = action.error ?: return
    NessiePageMargin {
        NessieNotice(error, tone = NessieTone.Danger) {
            if (retries) NessieButton(session.adminText("common.retry"), action::retry,
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact)
        }
    }
}

/** A full-width action of a screen or a sheet. */
@Composable
internal fun OrgButton(
    title: String,
    primary: Boolean = false,
    destructive: Boolean = false,
    loading: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) = NessiePageMargin {
    NessieButton(title, onClick,
        variant = if (primary) NessieButtonVariant.Primary else NessieButtonVariant.Secondary,
        destructive = destructive, fullWidth = true, isLoading = loading, enabled = enabled && !loading)
}

@Composable
internal fun OrgNote(text: String, tone: NessieTone = NessieTone.Info) =
    NessiePageMargin { NessieNotice(text, tone = tone) }

/** A labelled text field at the page margin. */
@Composable
internal fun OrgField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    required: Boolean = false,
    help: String? = null,
    error: String? = null,
    secure: Boolean = false,
    placeholder: String = label,
    limit: Int? = null,
    enabled: Boolean = true,
    keyboard: KeyboardOptions = KeyboardOptions.Default,
) = NessiePageMargin {
    NessieFormField(label, isRequired = required, help = help, error = error) {
        NessieTextField(value, onChange, placeholder, isSecure = secure, hasError = error != null, enabled = enabled,
            maxLength = limit, keyboardOptions = keyboard)
    }
}

/** A labelled choice at the page margin that answers at once. */
@Composable
internal fun OrgSelect(
    label: String,
    value: String,
    options: List<NessieOption<String>>,
    help: String? = null,
    enabled: Boolean = true,
    onChange: (String) -> Unit,
) = NessiePageMargin {
    NessieFormField(label, help = help) {
        NessieSelect(label, value, { if (it != value) onChange(it) }, options, enabled = enabled)
    }
}

/** A value to copy to another service, with Copy under it. */
@Composable
internal fun OrgCode(session: AdminSession, label: String, value: String) = NessiePageMargin {
    val clipboard = LocalClipboardManager.current
    var copied by remember(value) { mutableStateOf(false) }
    NessieFormField(label) {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            NessieCodeBlock(value)
            NessieButton(if (copied) session.adminText("common.copied") else session.adminText("common.copy"), {
                clipboard.setText(AnnotatedString(value))
                copied = true
            }, icon = NessieIconName.Copy, size = NessieButtonSize.Compact)
        }
    }
}

/** A row led by a picture behind the session. [paths] are tried in order until one answers. */
@Composable
internal fun OrgFaceRow(
    session: AdminSession,
    title: String,
    paths: List<String>,
    subtitle: String? = null,
    meta: String? = null,
    shape: NessieAvatarShape = NessieAvatarShape.Circle,
    revision: Int = 0,
    onClick: (() -> Unit)? = null,
) {
    val cache = rememberPictures(session.page, revision)
    val picture = menuPicture(rememberPersonPicture(cache, paths))
    NessieListRow(title, subtitle = subtitle, meta = meta,
        leading = NessieRowLeading.Avatar(title, image = picture, shape = shape),
        accessory = if (onClick == null) null else NessieRowAccessory.Chevron, subtitleLines = 3, onClick = onClick)
}

/** One page of rows the phone already holds. */
@Composable
internal fun <Row> OrgPaged(session: AdminSession, rows: List<Row>, content: @Composable (List<Row>) -> Unit) {
    var page by remember { mutableIntStateOf(1) }
    var size by remember { mutableIntStateOf(25) }
    val count = maxOf(1, (rows.size + size - 1) / size)
    val shown = minOf(page, count)
    content(rows.drop((shown - 1) * size).take(size))
    AdminPager(session, shown, count, rows.size, size, { page = it }) {
        size = it
        page = 1
    }
}
