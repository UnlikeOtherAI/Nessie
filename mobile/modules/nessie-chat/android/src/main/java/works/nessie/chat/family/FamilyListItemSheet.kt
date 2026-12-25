package works.nessie.chat

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/**
 * An item's small sheet: its name, who it is for, a day and optional time, a note and photos,
 * through the ticket writers the work dialog uses (`PATCH /api/v1/tasks/:id`, `/assign`, the one
 * upload door). Remove asks first and archives the item, as a work ticket is put away.
 * `onClose` is called once, with whether the list changed.
 */
@Composable
internal fun FamilyListItemSheet(
    session: PageSession, item: JSONObject, people: List<FamilyPerson>, onClose: (Boolean) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val due = remember(item) { FamilyDay.instant(item.text("dueDate")) }
    var title by remember(item) { mutableStateOf(item.text("title")) }
    var who by remember(item) { mutableStateOf(item.text("assigneeUserId")) }
    var hasDay by remember(item) { mutableStateOf(due != null) }
    var day by remember(item) { mutableStateOf(due ?: Date()) }
    var hasTime by remember(item) { mutableStateOf(due != null && !FamilyDay.isMidnight(due)) }
    var time by remember(item) { mutableStateOf(due ?: Date()) }
    var note by remember(item) { mutableStateOf(item.text("detail")) }
    var error by remember(item) { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var uploading by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    var changed by remember(item) { mutableStateOf(false) }
    var photoVersion by remember(item) { mutableIntStateOf(0) }
    val taskPath = "/api/v1/tasks/${segment(item.id)}"
    val shownTitle = item.text("title").ifEmpty { session.fam("lists.untitled") }
    val photos = readPage(item.id, photoVersion) {
        session.projObj("$taskPath/attachments").rows("attachments")
            .filter { !it.optBoolean("removed") && it.text("mime").startsWith("image/") }
    }.value.orEmpty()

    /** Adds a photo to the item through the one upload door. */
    fun addPhoto(read: suspend () -> JSONObject) {
        scope.launch {
            uploading = true
            error = null
            val added = familyTry {
                val saved = read()
                session.post("$taskPath/attachments", JSONObject().put("attachmentIds", JSONArray(listOf(saved.id))))
            }
            uploading = false
            if (added) {
                changed = true
                photoVersion++
            } else {
                error = session.fam("lists.sheet.photoFailed")
            }
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) addPhoto { session.uploadPicture(context, uri) }
    }
    // The camera, beside the library: the two ways the web's one file control offers.
    val camera = rememberCameraShot { outcome ->
        when {
            outcome == CameraOutcome.Refused -> error = session.fam("native.camera.denied")
            outcome is CameraOutcome.Taken -> addPhoto { outcome.photo.use { session.uploadPicture(context, it.uri) } }
        }
    }

    fun save() {
        val name = title.trim()
        if (name.isEmpty()) {
            error = session.fam("lists.sheet.nameRequired")
            return
        }
        // The instant the fields name: local midnight for a day with no time.
        val next = when {
            !hasDay -> null
            hasTime -> FamilyDay.joining(day, time)
            else -> FamilyDay.startOfDay(day)
        }
        val fields = JSONObject()
        if (name != item.text("title")) fields.put("title", name)
        val detail = note.trim()
        if (detail != item.text("detail")) fields.put("detail", if (detail.isEmpty()) JSONObject.NULL else detail)
        if (next?.time != due?.time) fields.put("dueDate", next?.let { FamilyDay.iso(it) } ?: JSONObject.NULL)
        error = null
        saving = true
        scope.launch {
            val saved = familyTry {
                if (fields.length() > 0) session.exchange(taskPath, "PATCH", fields)
                if (who != item.text("assigneeUserId")) {
                    session.post("$taskPath/assign", JSONObject()
                        .put("assigneeUserId", if (who.isEmpty()) JSONObject.NULL else who)
                        .put("assigneeAgentId", JSONObject.NULL))
                }
            }
            saving = false
            if (saved) onClose(true) else error = session.fam("lists.sheet.saveFailed")
        }
    }

    NessieSheet(
        session.fam("lists.sheet.title"),
        isPresented = true,
        onClose = { if (!saving) onClose(changed) },
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            session.fam("lists.sheet.save"), enabled = !saving && !uploading, isLoading = saving,
        ) { save() },
    ) {
        NessiePageMargin {
            NessieFormField(session.fam("lists.sheet.name"), isRequired = true, error = error) {
                NessieTextField(title, { title = it }, session.fam("lists.sheet.name"), enabled = !saving)
            }
        }
        NessiePageMargin {
            NessieFormField(session.fam("lists.sheet.who")) {
                NessieSelect(
                    session.fam("lists.sheet.nobody"), who, { who = it },
                    listOf(NessieOption("", session.fam("lists.sheet.nobody"))) + people.map {
                        NessieOption(it.id, if (it.isSelf) session.fam("lists.sheet.you") else it.name)
                    },
                    enabled = !saving,
                )
            }
        }
        NessieSection(footer = session.fam("lists.sheet.dayHelp")) {
            NessieSwitchRow(session.fam("lists.sheet.day"), hasDay, { hasDay = it }, icon = NessieIconName.Calendar)
            if (hasDay) {
                NessiePageMargin {
                    LocalDateTimeRow(session.copy, session.fam("lists.sheet.day"), day, { day = it })
                }
                NessieSwitchRow(session.fam("lists.sheet.time"), hasTime, { hasTime = it }, icon = NessieIconName.Clock)
                if (hasTime) NessiePageMargin {
                    LocalDateTimeRow(
                        session.copy, session.fam("lists.sheet.time"), time, { time = it }, mode = NessieDateMode.Time)
                }
            }
        }
        NessiePageMargin {
            NessieFormField(session.fam("lists.sheet.note")) {
                NessieTextArea(
                    note, { note = it }, session.fam("lists.sheet.note"), minLines = 2, maxLines = 6,
                    enabled = !saving,
                )
            }
        }
        if (photos.isNotEmpty()) {
            Row(
                Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = NessieSpace.s16),
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            ) {
                photos.forEach { photo -> key(photo.id) { FamilyPhotoThumb(session, photo) } }
            }
        }
        NessiePageMargin {
            NessieButtonRow {
                NessieButton(
                    session.fam(when {
                        uploading -> "lists.sheet.photoAdding"
                        photos.isEmpty() -> "lists.sheet.photoAdd"
                        else -> "lists.sheet.photoAnother"
                    }),
                    onClick = {
                        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                    },
                    icon = NessieIconName.Image, fullWidth = camera == null, isLoading = uploading,
                    enabled = !uploading,
                )
                if (camera != null) NessieButton(
                    session.fam("native.camera.take"), onClick = camera, icon = NessieIconName.Camera,
                    isLoading = uploading, enabled = !uploading,
                )
            }
        }
        NessiePageMargin {
            NessieButton(
                session.fam("lists.sheet.remove"), onClick = { confirmRemove = true }, icon = NessieIconName.Trash,
                variant = NessieButtonVariant.Plain, destructive = true, fullWidth = true, enabled = !saving,
            )
        }
    }
    NessieConfirm(
        isPresented = confirmRemove,
        title = session.fam("lists.sheet.removeTitle"),
        confirmTitle = session.fam("lists.sheet.removeConfirm"),
        cancelTitle = session.fam("lists.sheet.keep"),
        onConfirm = {
            confirmRemove = false
            saving = true
            scope.launch {
                val removed = familyTry {
                    session.exchange(taskPath, "PATCH", JSONObject().put("archivedAt", FamilyDay.iso(Date())))
                }
                saving = false
                if (removed) onClose(true) else error = session.fam("lists.sheet.removeFailed")
            }
        },
        onDismiss = { confirmRemove = false },
        message = session.fam("lists.sheet.removeBody", "title" to shownTitle),
    )
}

/** One photo of an item, read with the person's own access. */
@Composable
private fun FamilyPhotoThumb(session: PageSession, attachment: JSONObject) {
    val path = attachment.text("thumbnailPath").ifEmpty { attachment.text("downloadPath") }
    val cache = LocalContext.current.cacheDir
    val image = readPageWithPolicy(path to LocalGrantRevision.current, 0, true) {
        check(path.startsWith("/api/"))
        session.attachmentImage(path, cache).asImageBitmap()
    }.value
    Box(
        Modifier.size(NessieSize.avatarXxl).clip(RoundedCornerShape(NessieRadius.md)),
        contentAlignment = Alignment.Center,
    ) {
        if (image != null) {
            Image(image, attachment.text("filename"), Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            NessieIcon(NessieIconName.FileImage, size = NessieIconSize.Lg, color = NessieColorRole.InkSubtle)
        }
    }
}

/** The Nessie recruit whose job is the family's meals and shopping (`NessieRecruitKey`). */
private const val LISTS_HELPER = "basil"

private suspend fun PageSession.familyListsConversation(): JSONObject {
    val recruits = familyOptional { projObj("/api/v1/agents/recruits").rows("recruits") }.orEmpty()
    val hired = recruits.firstOrNull { it.text("key") == LISTS_HELPER }?.text("hiredAgentId").orEmpty()
    if (hired.isNotEmpty()) {
        return post("/api/v1/messaging/channels/conversations",
            JSONObject().put("agentIds", JSONArray(listOf(hired))).put("userIds", JSONArray()))
    }
    return familyAssistantChat()
}

/**
 * A photo of the fridge or a recipe, sent to whoever reads it for the Shopping list: the family's
 * hired meals-and-shopping helper when there is one, otherwise the person's own assistant, which
 * holds the list tools already. Returns the chat it was sent to, or null when it was not sent.
 */
internal suspend fun PageSession.familyPhotoToList(context: Context, uri: Uri, list: FamilyList): String? = try {
    coroutineScope {
        val upload = async { uploadPicture(context, uri) }
        val channel = familyListsConversation()
        val saved = upload.await()
        val thread = channel.text("defaultThreadId")
        if (thread.isEmpty() || channel.id.isEmpty() || saved.id.isEmpty()) null else {
            post("/api/v1/messaging/threads/${segment(thread)}/messages", JSONObject()
                .put("content", fam("lists.photo.line", "list" to list.name))
                .put("attachmentIds", JSONArray(listOf(saved.id))))
            channel.id
        }
    }
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}
