package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** A space or an importable page shown in the Documents picker. */
internal data class TableImportDocument(val id: String, val title: String) {
    companion object {
        fun accepts(kind: String, title: String): Boolean =
            kind == "spreadsheet" || (kind == "file" && tableImportableName(title))
    }
}

/** Each read owns its result, including failures. Selecting A, B and A again
 * must discard both earlier replies, even when the space ID matches. */
internal class TableImportDirectory {
    var spaces by mutableStateOf<List<TableImportDocument>>(emptyList())
        private set
    var spaceId by mutableStateOf<String?>(null)
        private set
    var documents by mutableStateOf<List<TableImportDocument>>(emptyList())
        private set
    var failure by mutableStateOf<String?>(null)
        private set
    var pending by mutableStateOf<Any?>(null)
        private set

    fun begin(id: String?): Any? {
        if (id != null && spaces.none { it.id == id }) return null
        if (pending != null && id == spaceId) return null
        if (id == null) spaces = emptyList()
        spaceId = id
        documents = emptyList()
        failure = null
        return Any().also { pending = it }
    }

    fun finish(token: Any, items: List<TableImportDocument> = emptyList(), failure: String? = null) {
        if (token !== pending) return
        pending = null
        this.failure = failure
        if (spaceId == null) spaces = items else documents = items
    }
}
