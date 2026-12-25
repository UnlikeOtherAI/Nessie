package works.nessie.chat

import android.content.ContentResolver
import android.graphics.Bitmap
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** One of a long list, chosen in a searchable sheet. [empty] stands while nothing in [options] is chosen. */
@Composable
internal fun OrgPickRow(
    session: AdminSession,
    label: String,
    value: String,
    options: List<NessieOption<String>>,
    empty: String? = null,
    enabled: Boolean = true,
    choose: (String) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    NessieListRow(label, subtitle = options.firstOrNull { it.value == value }?.title ?: empty ?: value,
        accessory = NessieRowAccessory.Chevron, onClick = if (enabled) ({ picking = true }) else null)
    NessieSelectSheet(label, picking, { picking = false }, options, session.adminText("common.noMatches"),
        value = value, onChange = { if (it != value) choose(it) })
}

/** Any number of a long list, chosen in a searchable sheet. */
@Composable
internal fun OrgPickManyRow(
    session: AdminSession,
    label: String,
    values: Set<String>,
    options: List<NessieOption<String>>,
    empty: String? = null,
    enabled: Boolean = true,
    onChange: (Set<String>) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    val names = options.filter { it.value in values }.joinToString(", ") { it.title }
    NessieListRow(label, subtitle = names.ifEmpty { empty }, accessory = NessieRowAccessory.Chevron,
        subtitleLines = 4, onClick = if (enabled) ({ picking = true }) else null)
    NessieSelectSheet(label, picking, { picking = false }, options, session.adminText("common.noMatches"),
        values = values.toList(), onChangeValues = { onChange(it.toSet()) })
}

/** A line of a section that [commit]s when it is left. */
@Composable
internal fun OrgLineField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    enabled: Boolean = true,
    commit: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val latest by rememberUpdatedState(commit)
    NessieInlineField(label, value, onChange, enabled = enabled, onFocusChange = { now ->
        val left = focused && !now
        focused = now
        if (left) latest()
    })
}

/** How a setting that saves at once is doing, at the page margin. */
@Composable
internal fun OrgSaved(session: AdminSession, action: OrgAction) {
    if (action.error != null) OrgProblem(session, action, retries = true)
    else if (action.state != NessieSaveState.Idle) NessiePageMargin { NessieSaveStatus(action.state) }
}

/** A chosen file. Its bytes stay where they are until it is sent. */
internal class OrgFile(val uri: Uri, val name: String, val mime: String)

/** Chooses one file of [types], no larger than [limit] bytes. */
@Composable
internal fun OrgFileButton(
    title: String,
    types: Array<String>,
    limit: Long,
    busy: Boolean = false,
    refused: () -> Unit,
    chosen: (OrgFile) -> Unit,
) {
    val resolver = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            val file = describe(resolver, uri, types, limit)
            if (file == null) refused() else chosen(file)
        }
    }
    OrgButton(title, loading = busy) { picker.launch(types) }
}

private suspend fun describe(resolver: ContentResolver, uri: Uri, types: Array<String>, limit: Long): OrgFile? =
    withContext(Dispatchers.IO) {
        runCatching {
            val columns = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
            val (name, size) = checkNotNull(resolver.query(uri, columns, null, null, null)).use {
                check(it.moveToFirst())
                it.getString(0) to (if (it.isNull(1)) 0L else it.getLong(1))
            }
            val mime = checkNotNull(resolver.getType(uri))
            OrgFile(uri, name, mime).takeIf { size <= limit && mime in types }
        }.getOrNull()
    }

/**
 * Picks a photo, frames it, and hands [save] the framed square as a PNG file's address.
 * Answers with what opens the picker.
 */
@Composable
internal fun rememberOrgPhoto(
    session: AdminSession,
    name: String,
    title: String,
    use: String,
    failure: String,
    saved: () -> Unit,
    save: suspend (uri: String) -> Unit,
): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val action = rememberOrgAction()
    var cropping by remember { mutableStateOf<Bitmap?>(null) }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            action.reset()
            try {
                cropping = withContext(Dispatchers.IO) {
                    decodeAdminPhoto(checkNotNull(context.contentResolver.openInputStream(uri)).use { it.readBytes() })
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                action.refuse(failure)
            }
        }
    }
    val photo = cropping
    if (photo == null) OrgProblem(session, action)
    else PhotoCropSheet(photo, name, PhotoCropWords(title, session.adminText("common.crop.descriptionRounded"), use,
        session.adminText("common.crop.zoom"), session.adminText("settings.avatar.horizontal"),
        session.adminText("settings.avatar.vertical")), saving = action.busy, problem = action.error,
        onClose = { cropping = null; action.reset() }) { crop ->
        action.run("photo", { session.orgMessage(it, failure) }) {
            withContext(Dispatchers.Default) { crop.applied(photo) }.asPngUpload(context) { save(it) }
            cropping = null
            saved()
        }
    }
    return { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
}
