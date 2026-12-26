package works.nessie.chat

import org.json.JSONObject
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieTone

/** What a row says about its page beyond its name. The same rules live in ios/Docs/DocsBadges.swift. */
internal object DocsBadges {
    /** The words under the title: who else can reach it, and why it is not searchable yet. */
    fun details(session: PageSession, row: JSONObject): String = projDetails(
        if (row.optBoolean("sharedByLink")) session.docs("badge.sharedByLink") else "",
        indexing(session, row.obj("indexing")),
    )

    /** The one state worth a mark: indexing that gave up, or a document nobody has published. */
    fun accessory(session: PageSession, row: JSONObject): NessieRowAccessory? {
        if (failedIndexing(row)) {
            return NessieRowAccessory.Pill(session.docs("indexing.failed"), NessieTone.Warning)
        }
        if (row.text("status") != "draft") return null
        if (row.obj("latestVersion").text("authorType") == "agent") {
            return NessieRowAccessory.Pill(session.docs("badge.agentDraft"), NessieTone.Accent)
        }
        val kind = row.text("kind")
        if (kind != "document" && kind.isNotEmpty()) return null
        return NessieRowAccessory.Pill(session.docs("status.draft"), NessieTone.Warning)
    }

    fun failedIndexing(row: JSONObject): Boolean = row.obj("indexing").text("state") == "failed"

    /** Get Info's "Search" line: the row's words, and what a row stays quiet about. */
    fun searchSentence(session: PageSession, state: JSONObject): String? =
        when (state.text("state") to state.text("reason")) {
            "indexed" to "" -> session.docs("info.searchable")
            "failed" to "" -> session.docs("indexing.failed")
            "not_indexed" to "draft" -> session.docs("info.notIndexedDraft")
            "not_indexed" to "unsaved" -> session.docs("info.notIndexedUnsaved")
            else -> indexing(session, state).ifEmpty { null }
        }

    /** Quiet for what is searchable, and for a draft, which is indexed when it is published. */
    private fun indexing(session: PageSession, state: JSONObject): String = when (state.text("state")) {
        "pending" -> session.docs(if (state.text("stage") == "extract") "indexing.extract" else "indexing.embed")
        "not_indexed" -> when (state.text("reason")) {
            "unsupported" -> session.docs("indexing.unsupported")
            "too_large" -> session.docs("indexing.tooLarge", "size" to "128 MB")
            "empty" -> session.docs("indexing.empty")
            else -> ""
        }
        else -> ""
    }
}

/** Starts indexing again for a page where it gave up. */
internal suspend fun DocsApi.reindex(session: PageSession, pageId: String) {
    session.exchange("/api/v1/knowledge/pages/${segment(pageId)}/reindex", "POST", JSONObject())
}
