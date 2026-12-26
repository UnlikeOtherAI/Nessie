package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** One sitting with a file, saved when the app leaves the front and closed when the screen does. */
@Composable
private fun rememberWebSession(session: PageSession, page: DocsPage): DocsWebSession {
    val context = LocalContext.current
    val view = LocalView.current
    val sitting = remember(page.id) {
        DocsWebSession(session, context.applicationContext, DocsDraftStore(context, session.route, page.id))
    }
    DisposableEffect(sitting, view) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_PAUSE) sitting.flush() }
        lifecycle?.addObserver(observer)
        onDispose {
            lifecycle?.removeObserver(observer)
            sitting.leave()
        }
    }
    return sitting
}

/**
 * An HTML file: the page as the phone draws it, and its source to read or to change. [writable] says whether this
 * person may change this file here, [code] whether its source is shown in place of the page, and [live] is what the
 * designer is writing into it. [onTyping] hears whether the person is in its source now.
 */
@Composable
internal fun DocsWebView(
    session: PageSession, page: DocsPage, version: DocsVersion, writable: Boolean, code: MutableState<Boolean>,
    live: DocsLiveDraft, onTyping: (Boolean) -> Unit, changed: () -> Unit,
) {
    val cache = LocalContext.current.cacheDir
    val sitting = rememberWebSession(session, page)
    val player = remember(page.id) { DocsWebPlayer(session, cache) }
    DisposableEffect(player) { onDispose { player.leave() } }
    var showsCode by code
    var attempt by remember { mutableIntStateOf(0) }
    val refresh by rememberUpdatedState(changed)
    val revision = version.file.key
    LaunchedEffect(sitting, revision, writable, attempt) {
        sitting.read(page, version, writable) { refresh() }
        live.shown(revision)
    }

    val edit = sitting.edit
    if (edit == null) {
        if (sitting.failed) {
            NessieErrorState(session.docs("web.loadError"), onRetry = { attempt++ })
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        }
        return
    }
    NessiePageMargin {
        NessieSegmentedControl(
            session.docs("view.label"), showsCode,
            { shown ->
                showsCode = shown
                if (shown) player.rest() else sitting.flush()
            },
            listOf(NessieOption(false, session.docs("view.preview")), NessieOption(true, session.docs("view.code"))),
        )
    }
    DocsWebStanding(session, sitting, edit, showsCode)
    when {
        !showsCode -> {
            val draft = live.files?.firstOrNull()?.text
            DocsWebPreview(session, page, player, draft ?: edit.draft, draft != null, writable, attempt) { attempt++ }
        }
        writable && sitting.isPlain -> DocsWebSource(session, sitting, edit.draft, onTyping)
        else -> DocsSourceView(session, page, DocsApi.downloadPath(page, version), version, drawn = true)
    }
}

/** How the words on screen stand to those that are saved. */
@Composable
private fun DocsWebStanding(session: PageSession, sitting: DocsWebSession, edit: DocsHtmlEdit, code: Boolean) {
    var kept by remember { mutableStateOf<String?>(null) }
    val held = edit.held
    // The page follows its two views at once when there is nothing to say about the words.
    val stands = sitting.restored != null || sitting.notKept || held != null || sitting.state != NessieSaveState.Idle
    if (stands) NessiePageMargin {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            sitting.restored?.let {
                NessieNotice(it, tone = if (held == null) NessieTone.Info else NessieTone.Warning)
            }
            if (sitting.notKept) NessieNotice(session.docs("held.notKept"), tone = NessieTone.Danger)
            when {
                held != null -> {
                    NessieNotice(session.docs("web.conflict"), tone = NessieTone.Warning)
                    // What stands is settled in the text, so the way to save it is there.
                    if (code && edit.review != null) {
                        NessieButton(
                            session.docs("action.retry"), sitting::resolve, variant = NessieButtonVariant.Primary,
                        )
                    }
                }
                sitting.state != NessieSaveState.Idle -> NessieSaveStatus(sitting.state, onRetry = sitting::retry)
            }
        }
    }
    if (held != null) {
        NessieSection {
            listOfNotNull(held, edit.heldAgain).forEach { words ->
                NessieListRow(
                    session.docs("held.title"),
                    leading = NessieRowLeading.Icon(NessieIconName.FileText, NessieTone.Neutral),
                    accessory = NessieRowAccessory.Chevron, onClick = { kept = words },
                )
            }
        }
    }
    kept?.let { words ->
        NessieSheet(session.docs("held.title"), true, { kept = null }, size = NessieSheetSize.Large) {
            NessiePageMargin { DocsBlocks(session, listOf(DocsBlock.Code("", words))) {} }
        }
    }
}

@Composable
private fun DocsWebSource(
    session: PageSession, sitting: DocsWebSession, draft: String, onTyping: (Boolean) -> Unit,
) {
    val typing by rememberUpdatedState(onTyping)
    DisposableEffect(sitting) { onDispose { typing(false) } }
    var focused by remember { mutableStateOf(false) }
    NessiePageMargin {
        NessieFormField(session.docs("web.source")) {
            NessieTextArea(
                draft, sitting::type, "",
                Modifier.onFocusChanged { now ->
                    if (now.isFocused == focused) return@onFocusChanged
                    focused = now.isFocused
                    typing(focused)
                    if (!focused) sitting.flush()
                },
                minLines = 16, maxLines = 10_000,
                // Code is typed as it is meant: no corrected words and no capital a tag did not ask for.
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
                ),
            )
        }
    }
}

/** The page itself. It is drawn from the newest words whenever it is looked at. */
@Composable
private fun DocsWebPreview(
    session: PageSession, page: DocsPage, player: DocsWebPlayer, source: String, isDraft: Boolean, writable: Boolean,
    attempt: Int, again: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val height = LocalConfiguration.current.screenHeightDp.toFloat()
    val scale = LocalDensity.current.fontScale
    BoxWithConstraints {
        val request by rememberUpdatedState(DocsWebRequest(source, maxWidth.value, height, scale, attempt, isDraft))
        val file by rememberUpdatedState(page)
        // A drawing that takes long is finished before the next begins, and those in between are passed over.
        LaunchedEffect(player) { snapshotFlow { request }.conflate().collect { player.draw(it, file) } }
        val document = player.document
        when {
            player.isBlank && !player.failed -> DocsWebBlank(session, page, isDraft, writable)
            document != null -> Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                NessieDrawnPage(
                    document, pictures = player.pictures, label = page.title, reach = player.reach,
                ) { name ->
                    scope.launch {
                        val id = player.act(name)
                        if (id != null) session.open("/knowledge-base/pages/${segment(id)}")
                    }
                }
                if (!player.isWhole) {
                    NessiePageMargin { NessieNotice(session.docs("web.partly"), tone = NessieTone.Info) }
                }
            }
            player.failed -> NessieErrorState(session.docs("web.loadError"), onRetry = again)
            else -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        }
    }
}

/** The designer has the page to write, or nobody has asked for anything yet. */
@Composable
private fun DocsWebBlank(session: PageSession, page: DocsPage, isDraft: Boolean, writable: Boolean) {
    if (isDraft || DocsDesignChats.turn(page.id).question != null) {
        val missed = DocsDesignChats.missedPhotos(page.id)
        NessieEmptyState(
            session.docs("design.working"),
            message = session.docs(if (missed) "design.photosMissed" else "design.workingHint"),
            icon = NessieIconName.Sparkles,
        )
    } else {
        NessieEmptyState(
            session.docs("design.blank"), message = if (writable) session.docs("design.blankHint") else null,
            icon = NessieIconName.Document,
        )
    }
}
