package works.nessie.chat

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a message to the designer is about, by the web's rules (`DesignConversation.tsx`): one wireframe or HTML file,
 * and the person's word that what the designer saves is shared with everyone who can open it.
 */
internal class DocsDesignContext(
    private val pageId: String, private val isWireframe: Boolean,
    /** The page of the wireframe on screen when the person turned to ask. An HTML file is one file and has none. */
    private val path: String?,
) {
    /** The conversation is private; the edits are not. */
    fun privacy(copy: PageCopy): String =
        copy.text("Docs", if (isWireframe) "wireframe.privacy" else "wireframe.filePrivacy")

    fun body(): JSONObject {
        val body = JSONObject().put("pageId", pageId).put("shareEdits", true)
        if (!isWireframe) body.put("kind", "html") else if (path != null) body.put("path", path)
        return body
    }
}

/**
 * The private conversations with the designer that were opened from their documents. The same conversation opened from
 * the channel list is an ordinary one, as on the web.
 */
internal object DocsDesignChats {
    private val contexts = ConcurrentHashMap<String, DocsDesignContext>()

    /** When the designer was asked for a page that had just been made, and the page's revision then. */
    private class Asked(val at: Long, val revision: Int)

    private val asked = ConcurrentHashMap<String, Asked>()

    /** Pages that were asked for without some of the photos chosen for them. */
    private val short = ConcurrentHashMap.newKeySet<String>()

    fun context(route: ConversationRoute): DocsDesignContext? =
        if (route.root.isEmpty()) contexts[route.thread] else null

    /** Whether the designer was asked for the page a moment ago and nothing has been written into it since. */
    fun awaits(page: DocsPage): Boolean = asked[page.id]?.let {
        it.revision == page.revision && System.currentTimeMillis() - it.at < 180_000
    } ?: false

    fun missedPhotos(pageId: String): Boolean = pageId in short

    fun began(pageId: String) {
        asked.remove(pageId)
    }

    /** Finds or makes this person's conversation about the document, and returns its address. */
    suspend fun open(session: PageSession, page: DocsPage, path: String? = null): String {
        val (channel, thread) = conversation(session, page)
        contexts[thread] = DocsDesignContext(page.id, page.kind == "package", path)
        return "/channels/${segment(channel)}/threads/${segment(thread)}"
    }

    /** Says the first thing in it. [pictures] are files beside the page, by name. */
    suspend fun ask(
        session: PageSession, page: DocsPage, words: String, pictures: List<String>, missedPhotos: Boolean = false,
    ) {
        val (_, thread) = conversation(session, page)
        val about = DocsDesignContext(page.id, page.kind == "package", null).body()
        if (pictures.isNotEmpty()) about.put("pictures", JSONArray(pictures))
        session.post(
            "/api/v1/messaging/threads/${segment(thread)}/messages",
            JSONObject().put("clientMessageId", UUID.randomUUID().toString()).put("content", words)
                .put("wireframeContext", about),
        )
        asked[page.id] = Asked(System.currentTimeMillis(), page.revision)
        if (missedPhotos) short += page.id
    }

    private suspend fun conversation(session: PageSession, page: DocsPage): Pair<String, String> {
        val found = session.post("/api/v1/knowledge/pages/${segment(page.id)}/design-conversation", JSONObject())
        val channel = found.text("channelId")
        val thread = found.text("threadId")
        if (channel.isEmpty() || thread.isEmpty()) throw PageFailure(session.docs("wireframe.chatError"))
        return channel to thread
    }
}
