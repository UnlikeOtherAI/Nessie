package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** What a file holds that may be no drawing at all. */
private class DocsDrawing(val document: NessieVectorDocument?)

/** An SVG file: the drawing, a larger copy of it to move around in, and its source. */
@Composable
internal fun DocsDrawingView(session: PageSession, page: DocsPage, path: String, version: DocsVersion) {
    val cache = LocalContext.current.cacheDir
    val actions = rememberActions()
    val read = readPage("docs-drawing:${version.id}:${version.draftRevision}", actions.version) {
        session.previewAttachment(path, cache, previewByteLimit) { file ->
            withContext(Dispatchers.IO) { DocsDrawing(NessieVectorDocument.read(file.readBytes())) }
        }
    }
    var source by remember(version.id) { mutableStateOf(false) }
    var expanded by remember(version.id) { mutableStateOf(false) }
    val found = read.value
    if (found != null && found.document == null) {
        DocsSourceView(session, page, path, version)
        return
    }
    NessiePageMargin {
        NessieSegmentedControl(
            session.docs("view.label"), source, { source = it },
            listOf(
                NessieOption(false, session.docs("view.preview")), NessieOption(true, session.docs("view.code")),
            ),
        )
    }
    if (source) {
        DocsSourceView(session, page, path, version, drawn = true)
        return
    }
    val drawing = found?.document
    when {
        drawing != null -> {
            NessiePageMargin { NessieVectorImage(drawing, label = page.title, onExpand = { expanded = true }) }
            if (!drawing.isComplete) {
                NessiePageMargin { NessieNotice(session.docs("drawing.partly"), tone = NessieTone.Info) }
            }
            NessieSheet(page.title, expanded, { expanded = false }, size = NessieSheetSize.Large, scrolls = false) {
                NessieVectorImage(
                    drawing, Modifier.weight(1f), page.title, NessieDiagramStyle.Explorable,
                    labels = diagramLabels(session.copy),
                )
            }
        }
        read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        else -> NessieErrorState(session.docs("error.fileLoad"), onRetry = actions::refresh)
    }
}
