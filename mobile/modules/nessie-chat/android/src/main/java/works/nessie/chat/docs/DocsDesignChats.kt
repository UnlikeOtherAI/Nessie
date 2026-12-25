package works.nessie.chat

import java.util.concurrent.ConcurrentHashMap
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

    fun context(route: ConversationRoute): DocsDesignContext? =
        if (route.root.isEmpty()) contexts[route.thread] else null

    /** Finds or makes this person's conversation about the document, and returns its address. */
    suspend fun open(session: PageSession, page: DocsPage, path: String? = null): String {
        val found = session.post("/api/v1/knowledge/pages/${segment(page.id)}/design-conversation", JSONObject())
        val channel = found.text("channelId")
        val thread = found.text("threadId")
        if (channel.isEmpty() || thread.isEmpty()) throw PageFailure(session.docs("wireframe.chatError"))
        contexts[thread] = DocsDesignContext(page.id, page.kind == "package", path)
        return "/channels/${segment(channel)}/threads/${segment(thread)}"
    }
}
