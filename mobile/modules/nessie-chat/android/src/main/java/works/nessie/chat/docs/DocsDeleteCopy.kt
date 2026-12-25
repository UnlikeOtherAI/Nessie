package works.nessie.chat

/**
 * Delete, in the words of what happens, asked once or twice as the web asks it: a second time for several items,
 * or for a folder that holds more than one.
 */
internal class DocsDeleteCopy(
    val pages: List<DocsPage>,
    /** What the one folder being deleted holds; null when the server could not say. */
    private val folderCount: Int?,
) {
    private val single: DocsPage? = pages.singleOrNull()

    val asksTwice: Boolean
        get() = when {
            single == null -> true
            !single.isFolder -> false
            else -> folderCount == null || folderCount > 1
        }

    private fun items(session: PageSession) = session.docsCount("delete.items", pages.size)

    fun title(session: PageSession, final: Boolean): String = when {
        final -> session.docs("delete.finalTitle")
        single != null -> session.docs("delete.titleOne", "title" to single.title)
        else -> session.docs("delete.titleItems", "items" to items(session))
    }

    fun confirm(session: PageSession, final: Boolean): String = when {
        final -> session.docs("delete.everything")
        asksTwice -> session.docs("delete.continue")
        else -> session.docs("action.delete")
    }

    fun message(session: PageSession, final: Boolean): String = if (final) last(session) else first(session)

    private fun first(session: PageSession): String {
        val page = single ?: return session.docs("delete.askItems", "items" to items(session)) + " " +
            session.docs("delete.uploadsNotice")
        val shares = page.value.optInt("shareCount")
        val shared = if (shares > 0) " " + session.docsCount("delete.shared", shares) else ""
        return ask(session, page) + " " + consequence(session, page) + shared
    }

    private fun last(session: PageSession): String {
        val what = when {
            single == null -> session.docs("delete.finalItems", "items" to items(session))
            folderCount != null && folderCount > 0 ->
                session.docsCount("delete.finalFolderCount", folderCount).replace("{{title}}", single.title)
            else -> session.docs("delete.finalFolderUncounted", "title" to single.title)
        }
        return what + " " + session.docs("delete.finalUndo")
    }

    private fun ask(session: PageSession, page: DocsPage): String = session.docs(
        when (page.kind) {
            "folder" -> "delete.askFolder"
            "document" -> "delete.askDocument"
            "spreadsheet" -> "delete.askSpreadsheet"
            else -> "delete.askFile"
        },
    )

    private fun consequence(session: PageSession, page: DocsPage): String = when {
        page.kind == "document" || page.kind == "spreadsheet" -> session.docs("delete.documentBody")
        !page.isFolder -> session.docs("delete.fileBody")
        folderCount == null ->
            session.docs("delete.folderUncounted") + " " + session.docs("delete.folderUploads")
        folderCount == 0 -> session.docs("delete.folderEmpty")
        else -> session.docsCount("delete.folderContains", folderCount) + " " + session.docs("delete.folderUploads")
    }
}
