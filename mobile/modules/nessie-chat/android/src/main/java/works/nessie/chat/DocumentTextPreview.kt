package works.nessie.chat

import android.util.Xml
import androidx.compose.runtime.*
import java.io.ByteArrayInputStream
import java.io.File
import java.util.zip.ZipFile
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.xmlpull.v1.XmlPullParser
import works.nessie.ui.*

@Composable
internal fun DocumentTextPreview(
    session: PageSession, name: String, path: String, cache: File, kind: PreviewKind, close: () -> Unit,
) {
    val copy = session.copy
    var retry by remember { mutableIntStateOf(0) }
    var text by remember(retry) { mutableStateOf<String?>(null) }
    var failed by remember(retry) { mutableStateOf(false) }
    LaunchedEffect(retry) {
        try {
            text = session.previewAttachment(path, cache, if (kind == PreviewKind.Text) 200_000L else 16_000_000L) {
                withContext(Dispatchers.IO) {
                    if (kind == PreviewKind.Text) it.readBytes().decodeToString(throwOnInvalidSequence = true)
                    else officeText(it, kind)
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        }
    }
    NessieSheet(name, true, close, subtitle = copy("Text preview"), size = NessieSheetSize.Large) {
        when {
            failed -> NessieErrorState(copy("Could not read the selected file."), onRetry = { retry++ })
            text == null -> NessieSpinner(label = copy("Loading…"))
            else -> NessieText(text.orEmpty(), selectable = true)
        }
    }
}

// Only read document text and cached cell values. Do not resolve relationships,
// evaluate formulas, extract archive paths, or load external resources.
internal fun officeText(file: File, kind: PreviewKind): String = ZipFile(file).use { zip ->
    require(zip.size() in 1..4096)
    val paths = zip.entries().asSequence().map { it.name }.toList()
    fun numbered(prefix: String) = paths.mapNotNull { path ->
        if (!path.startsWith(prefix) || !path.endsWith(".xml")) null
        else path.removePrefix(prefix).removeSuffix(".xml").toIntOrNull()?.let { it to path }
    }.sortedBy { it.first }.map { it.second }

    val parts = when (kind) {
        PreviewKind.Word -> listOf("word/document.xml")
        PreviewKind.Workbook -> listOf("xl/sharedStrings.xml").filter { it in paths } + numbered("xl/worksheets/sheet")
        PreviewKind.Slides -> numbered("ppt/slides/slide")
        else -> error("Unsupported document")
    }
    require(parts.size in 1..128)
    var budget = 4_000_000
    val strings = mutableListOf<String>()
    val result = StringBuilder()
    for (path in parts) {
        val part = requireNotNull(zip.getEntry(path))
        require(part.size in 1L..budget.toLong())
        budget -= part.size.toInt()
        val bytes = ByteArray(part.size.toInt())
        java.io.DataInputStream(zip.getInputStream(part)).use {
            it.readFully(bytes)
            check(it.read() == -1)
        }
        val xml = Xml.newPullParser().apply {
            setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true)
            setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false)
            setInput(ByteArrayInputStream(bytes), null)
        }
        val shared = path == "xl/sharedStrings.xml"
        var indexed = false
        val value = StringBuilder()
        while (xml.nextToken() != XmlPullParser.END_DOCUMENT) {
            require(xml.depth < 128 && xml.eventType != XmlPullParser.DOCDECL)
            if (xml.eventType == XmlPullParser.START_TAG) {
                when (xml.name) {
                    "c" -> indexed = xml.getAttributeValue(null, "t") == "s"
                    "t", "v" -> {
                        val content = xml.nextText()
                        if (shared) value.append(content)
                        else if (indexed && xml.name == "v") result.append(strings[content.toInt()])
                        else result.append(content)
                    }
                    "tab" -> result.append('\t')
                    "br" -> result.appendLine()
                }
            } else if (xml.eventType == XmlPullParser.END_TAG) {
                when (xml.name) {
                    "si" -> { strings.add(value.toString()); value.clear() }
                    "c" -> { indexed = false; result.append('\t') }
                    "p", "row" -> result.appendLine()
                }
            }
            require(result.length <= 200_000 && strings.size <= 50_000)
        }
        if (!shared) result.appendLine()
    }
    result.toString().trim().also { require(it.isNotBlank()) }
}
