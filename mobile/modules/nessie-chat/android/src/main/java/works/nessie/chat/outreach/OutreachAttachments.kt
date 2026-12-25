package works.nessie.chat

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

internal enum class OutreachAttachment { Video, Document, Link }

/** What a person adds to an email: pictures from the phone, which ride as attachments, and videos and
 * documents, which the email links to. */
@Stable
internal class OutreachAttachments(
    internal var session: PageSession, private val context: Context, private val actions: PageActions,
) {
    /** What the open sheet chooses. */
    var kind by mutableStateOf<OutreachAttachment?>(null)
        private set
    var link by mutableStateOf("")
        private set
    /** The video is one of the team's documents, not a web link. */
    var document by mutableStateOf<JSONObject?>(null)
        private set
    var picking by mutableStateOf(false)
    /** No picture could be taken from the video, so the person chooses one. */
    var needsCover by mutableStateOf(false)
        private set
    var append: (String) -> Unit = {}
    var choosePhotos: () -> Unit = {}
    var chooseFiles: () -> Unit = {}

    val busy get() = actions.busy != null
    val problem get() = actions.error
    private fun label(key: String) = outreachCopy(session, key)

    val menu get() = listOf(
        NessieMenuItem(label("m.fromPhotos"), NessieIconName.Image, enabled = !busy) { choosePhotos() },
        NessieMenuItem(label("m.fromFiles"), NessieIconName.Folder, enabled = !busy) { chooseFiles() },
        NessieMenuItem(label("m.video"), NessieIconName.FileVideo, enabled = !busy) { add(OutreachAttachment.Video) },
        NessieMenuItem(label("m.document"), NessieIconName.File, enabled = !busy) { add(OutreachAttachment.Document) },
    )

    private val target get() = document?.let { "/documents/${segment(it.text("spaceId"))}/${segment(it.id)}" } ?: link.trim()
    private val videoName get() = document?.clientMarketingLabel() ?: label("m.video")
    val ready get() = !busy && !needsCover && (document != null || outreachMediaLink(target))

    fun add(kind: OutreachAttachment) {
        this.kind = kind
        type("")
        picking = kind == OutreachAttachment.Document
    }
    fun type(link: String) { this.link = link; select(null) }
    fun select(document: JSONObject?) {
        this.document = document
        needsCover = false
        actions.clearError()
    }
    fun close() { kind = null; picking = false }

    private fun work(run: suspend () -> Unit) = actions.submit("attach", label("m.pictureFormat"), run)
    private fun insert(markup: String) { append(markup); close() }

    fun pictures(chosen: List<Uri>, named: Boolean) = work {
        for (uri in chosen) {
            val file = session.uploadPicture(context, uri)
            append(OutreachMarkup.picture(file.id, if (named) file.text("name") else label("m.picture")))
        }
    }

    /** A picture, or a frame of a video, that stands for the video in the email. */
    fun cover(uri: Uri) = work {
        val id = if (context.contentResolver.getType(uri)?.startsWith("video/") == true)
            session.uploadJpeg(context.cacheDir, "video-preview.jpg", videoStill(context, uri))
        else session.uploadPicture(context, uri).id
        insert(OutreachMarkup.picture(id, videoName, target, play = true))
    }

    /** A picture rides with the email. Any other document is a link to it. */
    fun document(page: JSONObject) {
        kind = null
        work {
            append(if (page.text("mime") in outreachMimes && page.optLong("sizeBytes") in 1..PICTURE_LIMIT)
                OutreachMarkup.picture(page.attachment(), page.clientMarketingLabel())
            else OutreachMarkup.link(page.clientMarketingLabel(), "/documents/${segment(page.text("spaceId"))}/${segment(page.id)}"))
        }
    }

    fun confirm() {
        if (kind == OutreachAttachment.Link) return insert(OutreachMarkup.link(target, target))
        work {
            try {
                val page = document
                if (page == null) {
                    val preview = session.post("$clientMarketingApi/email-media/link-preview", JSONObject().put("url", target))
                    insert(OutreachMarkup.picture(preview.text("attachmentId"),
                        preview.text("title").ifBlank { videoName }, target, play = true))
                } else {
                    require(page.optLong("sizeBytes") in 1..VIDEO_LIMIT)
                    val file = Uri.parse(session.download("/api/attachments/${page.attachment()}", "video.mp4", VIDEO_LIMIT))
                    val still = try { videoStill(context, file) } finally { file.path?.let { File(it).delete() } }
                    insert(OutreachMarkup.picture(session.uploadJpeg(context.cacheDir, "video-preview.jpg", still),
                        videoName, target, play = true))
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { needsCover = true }
        }
    }
}

private fun JSONObject.attachment(): String {
    val version = if (optBoolean("publishedReadOnly")) "publishedVersion" else "latestVersion"
    return UUID.fromString(obj(version).text("attachmentId")).toString()
}

/** Keeps the pickers of the attachments on the page. The bar above the keyboard, whose menu opens
 * them, goes away with the keyboard. */
@Composable
internal fun rememberOutreachAttachments(
    session: PageSession, actions: PageActions, append: (String) -> Unit,
): OutreachAttachments {
    val context = LocalContext.current
    val attachments = remember(session.route.owner, actions) { OutreachAttachments(session, context, actions) }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) {
        if (it.isNotEmpty()) attachments.pictures(it, named = false)
    }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) {
        if (it != null) attachments.pictures(listOf(it), named = true)
    }
    SideEffect {
        attachments.session = session
        attachments.append = append
        attachments.choosePhotos = {
            photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        }
        attachments.chooseFiles = { files.launch(arrayOf("image/*")) }
    }
    return attachments
}

/** Chooses the video, the document or the address of a link. */
@Composable
internal fun OutreachAttachmentSheet(session: PageSession, attachments: OutreachAttachments) {
    fun label(key: String) = outreachCopy(session, key)
    val kind = attachments.kind ?: return
    val video = kind == OutreachAttachment.Video
    val cover = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) {
        if (it != null) attachments.cover(it)
    }
    if (attachments.picking) {
        MailDocuments(session, { if (video) attachments.picking = false else attachments.close() },
            selectLabel = label("m.add"),
            include = {
                if (video) it.text("kind") == "file" && it.text("mime").startsWith("video/") else it.linksFromEmail()
            },
            onPicked = { page, _ -> if (video) attachments.select(page) else attachments.document(page) })
        return
    }
    if (kind == OutreachAttachment.Document) return
    NessieSheet(label(if (video) "m.video" else "f.link"), isPresented = true, onClose = attachments::close,
        confirm = NessieSheetAction(label("m.add"), attachments.ready, attachments.busy, attachments::confirm)) {
        attachments.problem?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        if (attachments.needsCover) NessiePageMargin {
            NessieNotice(label("m.noVideoPicture")) {
                NessieLink(label("chooseCover"), { cover.launch(arrayOf("image/*", "video/*")) })
            }
        }
        NessiePageMargin {
            val chosen = attachments.document
            if (chosen != null) NessieAttachmentPill(chosen.clientMarketingLabel(), icon = NessieIconName.FileVideo,
                onRemove = { attachments.select(null) })
            else NessieFormField(label(if (video) "m.videoLink" else "f.linkUrl"),
                help = if (video) label("m.videoHelp") else null) {
                NessieTextField(attachments.link, attachments::type, "https://", enabled = !attachments.busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false))
            }
        }
        if (video) NessiePageMargin {
            NessieLink(label("m.fromDocuments"), { attachments.picking = true }, icon = NessieIconName.Folder)
        }
    }
}

/** The menu that adds to an email written in a form. */
@Composable
internal fun OutreachEmailMedia(session: PageSession, actions: PageActions, append: (String) -> Unit) {
    fun label(key: String) = outreachCopy(session, key)
    val attachments = rememberOutreachAttachments(session, actions, append)
    NessiePageMargin {
        NessieMenu(listOf(attachments.menu + NessieMenuItem(label("f.link"), NessieIconName.Link,
            enabled = !attachments.busy) { attachments.add(OutreachAttachment.Link) }), label("m.insert")) {
            NessieChip(label("m.insert"), icon = NessieIconName.Attachment)
        }
    }
    OutreachAttachmentSheet(session, attachments)
}
