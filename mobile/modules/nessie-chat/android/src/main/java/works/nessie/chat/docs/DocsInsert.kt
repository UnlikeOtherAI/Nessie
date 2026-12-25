package works.nessie.chat

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** What is being put into a line of the editor. An empty path puts a picture at the end. */
internal sealed interface DocsInsertion {
    /** The line, and the words the link takes the place of. */
    data class DocumentLink(val path: List<Int>, val start: Int, val end: Int) : DocsInsertion
    data class Picture(val path: List<Int>) : DocsInsertion
}

internal fun MutableList<DocsBlock>.docsAddPicture(path: List<Int>, source: String) {
    val picture = DocsBlock.Image(source, "", "")
    if (path.isEmpty()) {
        add(picture)
        return
    }
    docsSiblings(path) { blocks, index -> blocks.add(index + 1, picture) }
}

private const val LONGEST_SIDE = 1_600

/** A photo as the data a document carries itself, scaled down so the document stays within its limit. */
private fun docsPictureSource(resolver: ContentResolver, uri: Uri): String? {
    val source = "data:image/jpeg;base64," + Base64.encodeToString(docsPictureJpeg(resolver, uri), Base64.NO_WRAP)
    return source.takeIf { DocsHTMLReader.isEmbeddedPicture(it) }
}

/** A photo no larger than a page needs it. Throws when this phone cannot read it. */
internal fun docsPictureJpeg(resolver: ContentResolver, uri: Uri): ByteArray {
    val decoded = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
        val size = info.size
        val scale = min(1f, LONGEST_SIDE.toFloat() / max(1, max(size.width, size.height)))
        decoder.setTargetSize(max(1, (size.width * scale).toInt()), max(1, (size.height * scale).toInt()))
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    }
    val flat = Bitmap.createBitmap(decoded.width, decoded.height, Bitmap.Config.ARGB_8888)
    Canvas(flat).apply {
        drawColor(Color.WHITE)
        drawBitmap(decoded, 0f, 0f, null)
    }
    val bytes = ByteArrayOutputStream()
    flat.compress(Bitmap.CompressFormat.JPEG, 85, bytes)
    return bytes.toByteArray()
}

/** The photo picker and the search for a document to link. */
@Composable
internal fun DocsInsertSheets(editor: DocsEditorSession, writing: DocsWriting) {
    val inserting = writing.inserting
    fun close() { writing.inserting = null }
    val session = editor.session
    val resolver = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    var picturePath by remember(editor) { mutableStateOf(emptyList<Int>()) }
    var failed by remember(editor) { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) {
            scope.launch {
                val source = try {
                    withContext(Dispatchers.Default) { docsPictureSource(resolver, uri) }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    null
                }
                failed = source == null
                if (source != null) editor.edit { it.docsAddPicture(picturePath, source) }
            }
        }
    }
    LaunchedEffect(inserting) {
        if (inserting !is DocsInsertion.Picture) return@LaunchedEffect
        picturePath = inserting.path
        close()
        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
    if (failed) NessiePageMargin { NessieNotice(session.docs("picture.failed"), tone = NessieTone.Warning) }
    val link = inserting as? DocsInsertion.DocumentLink
    NessieSheet(session.docs("link.document"), link != null, ::close) {
        if (link != null) {
            DocsDocumentSearch(session) { title, pageID ->
                writing.place(editor, link.path) { it.docsWikilink(link.start, link.end, title, pageID) }
                close()
            }
        }
    }
}

@Composable
private fun DocsDocumentSearch(session: PageSession, link: (String, String) -> Unit) {
    var query by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf(emptyList<JSONObject>()) }
    var searching by remember { mutableStateOf(false) }
    val words = query.trim()
    LaunchedEffect(words) {
        hits = emptyList()
        searching = false
        if (words.isEmpty()) return@LaunchedEffect
        delay(200)
        searching = true
        hits = try {
            val body = JSONObject().put("query", words).put("mode", "keyword").put("limit", 6)
            session.page("/api/v1/knowledge/search", body).rows("data").map { it.obj("page") }
                .filter { it.text("id").isNotEmpty() }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            // A search that fails still leaves the link to a page not written yet.
            emptyList()
        }
        searching = false
    }
    NessiePageMargin {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
            NessieSearchField(query, { query = it }, placeholder = session.docs("wikilink.suggestions"))
            if (words.isEmpty()) {
                NessieText(session.docs("wikilink.searchPrompt"), role = NessieTextRole.Footnote,
                    color = NessieColorRole.InkMuted)
            } else if (searching) {
                NessieSpinner(label = session.docs("wikilink.searching"))
            }
            for (page in hits) {
                NessieLink(page.text("title"), { link(page.text("title"), page.text("id")) },
                    icon = NessieIconName.Document)
            }
            if (words.isNotEmpty()) {
                NessieLink(session.docs("wikilink.linkUncreated", "title" to words), { link(words, "") },
                    icon = NessieIconName.Plus)
            }
        }
    }
}
