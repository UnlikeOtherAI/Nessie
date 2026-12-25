package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** The longest source that is laid out as text; the whole file still leaves through Share and Save. */
private const val DOCS_SOURCE_SHOWN = 200_000

/**
 * A file as its own source, beside the picture of it or in place of one that cannot be drawn here.
 * [drawn]: the drawn page is shown too, so nothing is missing.
 */
@Composable
internal fun DocsSourceView(
    session: PageSession, page: DocsPage, path: String, version: DocsVersion, drawn: Boolean = false,
) {
    val cache = LocalContext.current.cacheDir
    val actions = rememberActions()
    val read = readPage("docs-source:${version.id}:${version.draftRevision}", actions.version) {
        val file = pageCacheFile(session.download(path, page.title), cache)
        withContext(Dispatchers.IO) {
            try {
                file.bufferedReader().use { reader ->
                    val buffer = CharArray(DOCS_SOURCE_SHOWN + 1)
                    var length = 0
                    while (length < buffer.size) {
                        val count = reader.read(buffer, length, buffer.size - length)
                        if (count < 0) break
                        length += count
                    }
                    String(buffer, 0, minOf(length, DOCS_SOURCE_SHOWN)) to (length > DOCS_SOURCE_SHOWN)
                }
            } finally {
                file.delete()
            }
        }
    }
    if (!drawn) NessiePageMargin { NessieNotice(session.docs("source.notDrawn"), tone = NessieTone.Info) }
    val found = read.value
    when {
        found != null -> {
            NessiePageMargin { DocsBlocks(session, listOf(DocsBlock.Code("", found.first))) {} }
            if (found.second) {
                NessiePageMargin {
                    NessieText(
                        session.docs("source.truncated"), role = NessieTextRole.Footnote,
                        color = NessieColorRole.InkMuted,
                    )
                }
            }
        }
        read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        else -> NessieErrorState(session.docs("error.fileLoad"), onRetry = actions::refresh)
    }
}
