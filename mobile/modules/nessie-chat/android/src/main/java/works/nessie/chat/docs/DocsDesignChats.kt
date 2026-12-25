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

    /** The revision of a page that had just been made when the designer was asked for it, by the page's id. */
    private val asked = ConcurrentHashMap<String, Int>()

    /** Pages that were asked for without some of the photos chosen for them. */
    private val short = ConcurrentHashMap.newKeySet<String>()
    private val turns = ConcurrentHashMap<String, DocsDesignTurn>()

    fun context(route: ConversationRoute): DocsDesignContext? =
        if (route.root.isEmpty()) contexts[route.thread] else null

    /** What was last asked for on the page, kept while the app runs: the person may leave the page and come back. */
    fun turn(pageId: String): DocsDesignTurn = turns.getOrPut(pageId) { DocsDesignTurn() }

    /** Whether the designer was asked for a new page, is still at it, and has written nothing into it yet. */
    fun awaits(page: DocsPage): Boolean = asked[page.id] == page.revision && turn(page.id).question != null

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

    /**
     * Says something in it. [path] is the page of the wireframe on screen, [pictures] are files beside the page, by
     * name, and [isNew] says that nothing has been drawn on it yet.
     */
    suspend fun ask(
        session: PageSession, page: DocsPage, words: String, path: String? = null,
        pictures: List<String> = emptyList(), missedPhotos: Boolean = false, isNew: Boolean = false,
    ) {
        val (_, thread) = conversation(session, page)
        val about = DocsDesignContext(page.id, page.kind == "package", path).body()
        if (pictures.isNotEmpty()) about.put("pictures", JSONArray(pictures))
        val sent = session.post(
            "/api/v1/messaging/threads/${segment(thread)}/messages",
            JSONObject().put("clientMessageId", UUID.randomUUID().toString()).put("content", words)
                .put("wireframeContext", about),
        )
        if (isNew) asked[page.id] = page.revision
        if (missedPhotos) short += page.id
        turn(page.id).began(thread, sent.obj("message").text("createdAt"))
    }

    private suspend fun conversation(session: PageSession, page: DocsPage): Pair<String, String> {
        val found = session.post("/api/v1/knowledge/pages/${segment(page.id)}/design-conversation", JSONObject())
        val channel = found.text("channelId")
        val thread = found.text("threadId")
        if (channel.isEmpty() || thread.isEmpty()) throw PageFailure(session.docs("wireframe.chatError"))
        return channel to thread
    }
}
