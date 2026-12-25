package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.*

/** How a folder's rows are ordered, as the web's finder offers it. Folders stay first whatever is chosen. */
internal data class DocsSort(val key: Key = Key.Name, val descending: Boolean = false) {
    enum class Key { Name, Modified, Created, Size, Kind }

    /** The web's spelling of the choice, `name` or `name-desc`, which is also how it is kept. */
    val stored: String get() = key.name.lowercase() + if (descending) "-desc" else ""

    fun arrange(rows: List<DocsPage>): List<DocsPage> = rows.sortedWith { left, right ->
        val leftSize = left.sizeBytes.toLongOrNull()
        val rightSize = right.sizeBytes.toLongOrNull()
        when {
            left.isFolder != right.isFolder -> if (left.isFolder) -1 else 1
            // A row with no size goes last in both directions.
            key == Key.Size && (leftSize == null) != (rightSize == null) -> if (leftSize == null) 1 else -1
            else -> {
                val order = compare(left, right).let { if (descending) -it else it }
                if (order != 0) order else left.id.compareTo(right.id)
            }
        }
    }

    private fun compare(left: DocsPage, right: DocsPage): Int = when (key) {
        Key.Name -> left.title.compareTo(right.title, ignoreCase = true)
        Key.Modified -> left.updatedAt.compareTo(right.updatedAt)
        Key.Created -> left.value.text("createdAt").compareTo(right.value.text("createdAt"))
        Key.Size -> compareValues(left.sizeBytes.toLongOrNull(), right.sizeBytes.toLongOrNull())
        Key.Kind -> family(left).compareTo(family(right)).takeIf { it != 0 }
            ?: left.title.compareTo(right.title, ignoreCase = true)
    }

    private fun family(page: DocsPage): String =
        if (page.kind == "file") "file." + page.title.substringAfterLast('.', "").lowercase() else page.kind

    companion object {
        fun of(stored: String) = DocsSort(
            Key.entries.firstOrNull { it.name.lowercase() == stored.removeSuffix("-desc") } ?: Key.Name,
            stored.endsWith("-desc"),
        )
    }
}

internal fun DocsSort.Key.label(session: PageSession) = session.docs("sort." + name.lowercase())

/** The order this device last chose, and how to change it. */
@Composable
internal fun rememberDocsSort(): Pair<DocsSort, (DocsSort) -> Unit> {
    val context = LocalContext.current
    val preferences = remember { context.getSharedPreferences("nessie-docs", Context.MODE_PRIVATE) }
    var sort by remember { mutableStateOf(DocsSort.of(preferences.getString("sort", "").orEmpty())) }
    return sort to { next: DocsSort ->
        sort = next
        preferences.edit().putString("sort", next.stored).apply()
    }
}

/** The sheet that picks the order. */
@Composable
internal fun DocsSortSheet(session: PageSession, sort: DocsSort, choose: (DocsSort) -> Unit, close: () -> Unit) {
    NessieSheet(title = session.docs("sort.title"), isPresented = true, onClose = close) {
        NessieSection {
            for (key in DocsSort.Key.entries) {
                NessieChoiceRow(key.label(session), sort.key == key, onClick = { choose(sort.copy(key = key)) })
            }
        }
        NessieSection {
            NessieChoiceRow(
                session.docs("sort.ascending"), !sort.descending,
                onClick = { choose(sort.copy(descending = false)) },
            )
            NessieChoiceRow(
                session.docs("sort.descending"), sort.descending,
                onClick = { choose(sort.copy(descending = true)) },
            )
        }
    }
}
