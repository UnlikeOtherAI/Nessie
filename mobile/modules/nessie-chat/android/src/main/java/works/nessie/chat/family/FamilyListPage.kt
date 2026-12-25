package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import java.util.Date
import kotlinx.coroutines.launch
import works.nessie.family.ui.*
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
    var openItem by remember { mutableStateOf<FamilyListItem?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var renameError by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    var confirmClear by remember { mutableStateOf(false) }
    var listError by remember { mutableStateOf<String?>(null) }
    var photoState by remember { mutableStateOf(FamilyPhotoState.Idle) }
    val loaded = (state.phase as? NessieLoadPhase.Loaded)?.value
    val shopping = loaded?.list?.kind == FamilyListKind.Shopping
    LaunchedEffect(state, LocalGrantRevision.current) { state.load() }
    // Home and the rest of the family add to this list too.
    RefreshVisiblePage(session, state.phase is NessieLoadPhase.Loading, 60_000L) { scope.launch { state.load() } }

    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        val list = loaded?.list
        if (uri != null && list != null) scope.launch {
            photoState = FamilyPhotoState.Sending
            val channel = session.familyPhotoToList(context, uri, list)
            photoState = if (channel == null) FamilyPhotoState.Failed else FamilyPhotoState.Idle
            if (channel != null) session.open(FamilyPaths.conversation(channel))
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

    FamilyScreen(
        session, loaded?.list?.name ?: session.fam("lists.title"), spacing = FamSpace.pad,
        onRefresh = { state.load() }, more = manage,
    ) {
        FamilyStack(spacing = FamSpace.pad) {
            FamilyLoad(session, state.phase, rows = 6, retry = { scope.launch { state.load() } }) { list ->
                val kind = list.list.kind
                val open = state.open
                val ticked = state.ticked
                FamilyAddItemField(
                    session, draft, { draft = it },
                    placeholder = session.fam(when (kind) {
                        FamilyListKind.Shopping -> "lists.add.placeholderShopping"
                        FamilyListKind.ToDo -> "lists.add.placeholderToDo"
                        FamilyListKind.Other -> "lists.add.placeholder"
                    }),
                    busy = state.adding, add = ::add,
                    photo = if (!shopping) null else FamilyAddPhoto(photoState == FamilyPhotoState.Sending) {
                        photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                    },
                )
                if (photoState == FamilyPhotoState.Failed) FamilyRefusal(session.fam("lists.photo.failed"))
                state.refusal?.let { FamilyRefusal(it) }
                listError?.let { FamilyRefusal(it) }
                val rows = @Composable { items: List<FamilyListItem> ->
                    FamRows(items) { item ->
                        key(item.id) {
                            FamilyListItemRow(
                                session, item, list.people.firstOrNull { it.id == item.task.text("assigneeUserId") },
                                onToggle = { state.toggle(item) }, onOpen = { openItem = item },
                            )
                        }
                    }
                }
                if (open.isEmpty()) {
                    FamEmpty(
                        session.fam(when {
                            ticked.isNotEmpty() -> "lists.empty.allTicked"
                            kind == FamilyListKind.Shopping -> "lists.empty.shopping"
                            kind == FamilyListKind.ToDo -> "lists.empty.toDo"
                            else -> "lists.empty.other"
                        }),
                        icon = NessieIconName.CheckCircle,
                    )
                } else {
                    rows(open)
                }
                if (ticked.isNotEmpty()) {
                    FamSection(
                        session.fam(if (shopping) "lists.ticked.got" else "lists.ticked.done", "n" to ticked.size),
                        Modifier.padding(top = FamSpace.inner),
                        trailing = { FamLink(session.fam("lists.ticked.clear"), { confirmClear = true }) },
                    ) { rows(ticked) }
                }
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
                if (!state.clearTicked()) listError = session.fam("lists.clear.failed")
            }
        },
        onDismiss = { confirmClear = false },
        message = session.famCount(
            if (shopping) "lists.clear.bodyGot" else "lists.clear.bodyDone", state.ticked.size),
    )
}

/** A photo of what is running out, beside a list's field. */
internal class FamilyAddPhoto(val isSending: Boolean, val pick: () -> Unit)

/**
 * Add at the top of a list: one field, Done on the keyboard or the button adds, and the field
 * stays ready for the next item. Shopping also takes a photo of what is running out.
 */
@Composable
internal fun FamilyAddItemField(
    session: PageSession, text: String, onChange: (String) -> Unit, placeholder: String, busy: Boolean,
    add: () -> Unit, modifier: Modifier = Modifier, photo: FamilyAddPhoto? = null,
) = FamField(
    text, onChange, placeholder, modifier, label = session.fam("lists.add.label"), icon = NessieIconName.Plus,
    onSubmit = add,
) {
    if (photo != null) {
        if (photo.isSending) NessieSpinner(label = session.fam("lists.photo.sending"))
        else FamRoundButton(NessieIconName.Camera, session.fam("lists.photo.button"), photo.pick)
    }
    if (text.isNotBlank()) {
        FamRoundButton(
            NessieIconName.ArrowUp, session.fam("lists.add.label"), add, tone = FamRoundTone.Action, enabled = !busy)
    }
}

/** One item: the tick is its own target, and the rest of the row opens the item. */
@Composable
internal fun FamilyListItemRow(
    session: PageSession, item: FamilyListItem, person: FamilyPerson?, onToggle: () -> Unit, onOpen: () -> Unit,
) {
    val title = item.title.ifEmpty { session.fam("lists.untitled") }
    val day = remember(item.task, session.copy) { session.familyDayLine(item.task, Date()) }
    FamTickRow(
        title, item.ticked, session.fam(if (item.ticked) "lists.item.untick" else "lists.item.tick", "title" to title),
        session.fam("lists.item.open", "title" to title), onToggle, onOpen, note = day?.first,
        isLate = day?.second == true,
        trailing = person?.let {
            { FamDisc(it.disc, label = session.fam("lists.item.for", "name" to it.name)) }
        },
    )
}
