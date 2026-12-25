package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import kotlinx.coroutines.launch
import java.util.Date
import works.nessie.ui.*

private enum class FamilyPhotoState { Idle, Sending, Failed }

/**
 * `/family/lists/:id` — one list: add at the top, tick with one tap, ticked items folded below,
 * and each item's sheet. Parents rename a list and remove one of the family's own.
 */
@Composable
internal fun FamilyListPage(session: PageSession, boardId: String) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val state = remember(session.route.owner, boardId) { FamilyListState(session, scope, boardId) }
    SideEffect { state.session = session }
    var draft by remember { mutableStateOf("") }
    var showTicked by remember { mutableStateOf(false) }
    var openItem by remember { mutableStateOf<FamilyListItem?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var renameError by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    var confirmClear by remember { mutableStateOf(false) }
    var listError by remember { mutableStateOf<String?>(null) }
    var photoState by remember { mutableStateOf(FamilyPhotoState.Idle) }
    /** Said instead of the usual line when the camera, not the sending, was the problem. */
    var cameraProblem by remember { mutableStateOf<String?>(null) }
    val loaded = (state.phase as? NessieLoadPhase.Loaded)?.value
    val shopping = loaded?.list?.kind == FamilyListKind.Shopping
    LaunchedEffect(state, LocalGrantRevision.current) { state.load() }
    InboxLive(session, "family-list:$boardId", 60_000L, state.phase is NessieLoadPhase.Loading) {
        scope.launch { state.load() }
    }

    /** Sends a photo of what is running out to whoever keeps the list, and opens the chat it lands in. */
    fun sendPhoto(list: FamilyList, send: suspend () -> String?) {
        cameraProblem = null
        scope.launch {
            photoState = FamilyPhotoState.Sending
            val channel = send()
            photoState = if (channel == null) FamilyPhotoState.Failed else FamilyPhotoState.Idle
            if (channel != null) session.open(FamilyPaths.conversation(channel))
        }
    }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        val list = loaded?.list
        if (uri != null && list != null) sendPhoto(list) { session.familyPhotoToList(context, uri, list) }
    }
    // The camera, beside the library: the two ways the web's one file control offers.
    val camera = rememberCameraShot { outcome ->
        val list = loaded?.list
        when {
            outcome == CameraOutcome.Refused -> cameraProblem = session.fam("native.camera.denied")
            outcome is CameraOutcome.Taken && list != null -> sendPhoto(list) {
                outcome.photo.use { session.familyPhotoToList(context, it.uri, list) }
            }
        }
    }

    fun add() {
        val title = draft.trim()
        if (title.isEmpty()) return
        draft = ""
        state.add(title)
    }

    fun rename() {
        val name = newName.trim()
        if (name.isEmpty()) {
            renameError = session.fam("lists.name.required")
            return
        }
        saving = true
        scope.launch {
            if (state.rename(name)) renaming = false else renameError = session.fam("lists.name.renameFailed")
            saving = false
        }
    }

    // Only a parent renames or removes a list, and Shopping and To do are never removed here.
    val manage = loaded?.takeIf { it.viewer.parent }?.let { current ->
        listOfNotNull(
            NessieMenuItem(session.fam("lists.manage.rename"), icon = NessieIconName.Pencil) {
                newName = current.list.name
                renameError = null
                renaming = true
            },
            NessieMenuItem(session.fam("lists.manage.remove"), icon = NessieIconName.Trash, destructive = true) {
                confirmRemove = true
            }.takeIf { current.list.kind == FamilyListKind.Other },
        )
    }.orEmpty()

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { state.load() },
        topBar = {
            NessieTopBar(
                loaded?.list?.name ?: session.fam("lists.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
                overflow = if (manage.isEmpty()) emptyList() else listOf(manage),
            )
        },
    ) {
        NessieLoadState(state.phase, onRetry = { scope.launch { state.load() } }) { list ->
            val kind = list.list.kind
            val open = state.open
            val ticked = state.ticked
            NessiePageMargin {
                NessieText(
                    if (open.isEmpty()) session.fam("lists.count.none")
                    else session.famCount("lists.count.left", open.size),
                    role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
                )
            }
            FamilyAddItemField(
                session, draft, { draft = it },
                placeholder = session.fam(when (kind) {
                    FamilyListKind.Shopping -> "lists.add.placeholderShopping"
                    FamilyListKind.ToDo -> "lists.add.placeholderToDo"
                    FamilyListKind.Other -> "lists.add.placeholder"
                }),
                // The field stays ready while an add is on its way, as on the web: the state sends them in turn.
                busy = false, add = ::add,
            )
            // Shopping also takes a photo of what is running out.
            if (shopping) NessiePageMargin {
                val sending = photoState == FamilyPhotoState.Sending
                NessieButtonRow {
                    NessieButton(
                        session.fam(if (sending) "lists.photo.sending" else "lists.photo.button"),
                        onClick = {
                            photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        },
                        icon = NessieIconName.Image, variant = NessieButtonVariant.Plain,
                        size = NessieButtonSize.Compact, isLoading = sending, enabled = !sending,
                    )
                    if (camera != null) NessieButton(
                        session.fam("native.camera.take"), onClick = camera,
                        icon = NessieIconName.Camera, variant = NessieButtonVariant.Plain,
                        size = NessieButtonSize.Compact, enabled = !sending,
                    )
                }
            }
            val refused = cameraProblem
            if (refused != null) {
                FamilyRefusalLine(refused)
            } else if (photoState == FamilyPhotoState.Failed) {
                FamilyRefusalLine(session.fam("lists.photo.failed"))
            }
            state.refusal?.let { FamilyRefusalLine(it) }
            listError?.let { FamilyRefusalLine(it) }
            val row: @Composable (FamilyListItem) -> Unit = { item ->
                key(item.id) {
                    FamilyListItemRow(
                        session, item, list.people.firstOrNull { it.id == item.task.text("assigneeUserId") },
                        onToggle = { state.toggle(item) }, onOpen = { openItem = item },
                    )
                }
            }
            NessieSection {
                if (open.isEmpty()) {
                    NessieEmptyState(
                        session.fam(when {
                            ticked.isNotEmpty() -> "lists.empty.allTicked"
                            kind == FamilyListKind.Shopping -> "lists.empty.shopping"
                            kind == FamilyListKind.ToDo -> "lists.empty.toDo"
                            else -> "lists.empty.other"
                        }),
                        icon = NessieIconName.CheckCircle,
                    )
                } else {
                    open.forEach { row(it) }
                }
            }
            if (ticked.isNotEmpty()) {
                NessieSectionHeader(
                    session.fam(if (shopping) "lists.ticked.got" else "lists.ticked.done", "n" to ticked.size),
                    isExpanded = showTicked, onToggle = { showTicked = it },
                    trailing = { NessieLink(session.fam("lists.ticked.clear"), onClick = { confirmClear = true }) },
                )
                if (showTicked) NessieSection { ticked.forEach { row(it) } }
            }
        }
    }

    openItem?.let { item ->
        FamilyListItemSheet(session, item.task, loaded?.people.orEmpty()) { changed ->
            openItem = null
            if (changed) scope.launch { state.changed() }
        }
    }
    NessieSheet(
        session.fam("lists.name.renameTitle"),
        isPresented = renaming,
        onClose = { if (!saving) renaming = false },
        confirm = NessieSheetAction(session.fam("lists.name.save"), enabled = !saving, isLoading = saving) { rename() },
    ) {
        NessiePageMargin {
            NessieFormField(session.fam("lists.name.label"), isRequired = true, error = renameError) {
                NessieTextField(newName, { newName = it }, session.fam("lists.name.placeholder"), onSubmit = { rename() })
            }
        }
    }
    val name = loaded?.list?.name.orEmpty()
    NessieConfirm(
        isPresented = confirmRemove,
        title = session.fam("lists.remove.title", "list" to name),
        confirmTitle = session.fam("lists.remove.confirm"),
        cancelTitle = session.fam("lists.remove.cancel"),
        onConfirm = {
            confirmRemove = false
            scope.launch {
                if (state.remove()) session.emit("back")
                else listError = session.fam("lists.remove.failed", "list" to name)
            }
        },
        onDismiss = { confirmRemove = false },
        message = session.fam("lists.remove.body", "list" to name),
    )
    NessieConfirm(
        isPresented = confirmClear,
        title = session.fam("lists.clear.title"),
        confirmTitle = session.fam("lists.clear.confirm"),
        cancelTitle = session.fam("lists.clear.cancel"),
        onConfirm = {
            confirmClear = false
            listError = null
            scope.launch {
                if (state.clearTicked()) showTicked = false else listError = session.fam("lists.clear.failed")
            }
        },
        onDismiss = { confirmClear = false },
        message = session.famCount(
            if (shopping) "lists.clear.bodyGot" else "lists.clear.bodyDone", state.ticked.size),
    )
}

/**
 * Add at the top of a list: one field, Done on the keyboard or the button adds, and the field
 * stays ready for the next item.
 */
@Composable
internal fun FamilyAddItemField(
    session: PageSession, text: String, onChange: (String) -> Unit, placeholder: String, busy: Boolean,
    add: () -> Unit,
) {
    // What was said is written after what the field holds, as on the web.
    val mic = rememberDictationControl(session) { words -> onChange(familyDictated(text, words).take(500)) }
    NessieRowLayout(
        leading = { NessieIcon(NessieIconName.Plus, color = NessieColorRole.InkSubtle) },
        trailing = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                FamilyMicrophone(mic)
                NessieIconButton(
                    NessieIconName.ArrowUp, session.fam("lists.add.label"), add,
                    variant = NessieIconButtonVariant.Filled, size = NessieButtonSize.Compact,
                    enabled = !busy && text.isNotBlank(),
                )
            }
        },
    ) {
        NessieTextField(text, onChange, placeholder, onSubmit = add)
    }
    mic?.let { NessiePageMargin { DictationFeedback(it, session.copy) } }
}

/** One item: the tick is its own target, and the rest of the row opens the item. */
@Composable
internal fun FamilyListItemRow(
    session: PageSession, item: FamilyListItem, person: FamilyPerson?, onToggle: () -> Unit, onOpen: () -> Unit,
) {
    val title = item.title.ifEmpty { session.fam("lists.untitled") }
    val day = remember(item.task, session.copy) { session.familyDayLine(item.task, Date()) }
    val trailing: (@Composable () -> Unit)? =
        if (person == null) null else ({
            Row(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FamilyColourDots(listOf(person.colour))
                NessieAvatar(person.name, size = NessieAvatarSize.Sm)
            }
        })
    NessieRowLayout(
        leading = {
            NessiePressable(
                onToggle,
                Modifier.sizeIn(minWidth = NessieSize.touchTarget, minHeight = NessieSize.touchTarget),
                feedback = NessieFeedback.Fade, role = Role.Checkbox,
                label = session.fam(if (item.ticked) "lists.item.untick" else "lists.item.tick", "title" to title),
                contentAlignment = Alignment.Center,
            ) { NessieSelectionMark(NessieChoiceKind.Multiple, item.ticked) }
        },
        trailing = trailing,
    ) {
        NessiePressable(
            onOpen, Modifier.fillMaxWidth(), feedback = NessieFeedback.Fade,
            label = session.fam("lists.item.open", "title" to title),
        ) {
            Column {
                // The row is named "Open <title>", so the title is not read a second time.
                NessieText(
                    title, Modifier.clearAndSetSemantics { },
                    color = if (item.ticked) NessieColorRole.InkSubtle else NessieColorRole.Ink,
                )
                val hasPhoto = item.task.optInt("attachmentCount") > 0
                if (day != null || hasPhoto) Row(
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (day != null) {
                        // A ticked item keeps its day, quietly said, as on the web; only an open one says it is late.
                        val late = !item.ticked && day.second
                        NessieText(
                            day.first, role = NessieTextRole.Footnote,
                            color = if (late) NessieColorRole.DangerText else NessieColorRole.InkMuted,
                        )
                    }
                    if (hasPhoto) NessieIcon(
                        NessieIconName.Image, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted,
                        label = session.fam("lists.item.hasPhoto"),
                    )
                }
            }
        }
    }
}
