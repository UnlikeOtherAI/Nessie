package works.nessie.chat

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import works.nessie.ui.*

internal object TranscriptPicturesRegistry {
    private val instances = java.util.Collections.newSetFromMap(java.util.WeakHashMap<TranscriptPictures, Boolean>())

    @Synchronized
    fun track(instance: TranscriptPictures) {
        instances.add(instance)
    }

    @Synchronized
    fun trimAll() {
        instances.forEach { it.trimMemory() }
    }
}

/** Coalesce portrait reads in one transcript. Never share authenticated bytes across grants. */
internal class TranscriptPictures(private val session: PageSession) {
    private val reads = mutableMapOf<String, Mutex>()
    private val pictures = object : android.util.LruCache<String, String>(1024 * 1024) {
        override fun sizeOf(key: String, value: String) = value.length.coerceAtLeast(1)
    }

    init {
        TranscriptPicturesRegistry.track(this)
    }

    fun trimMemory() {
        pictures.evictAll()
    }

    suspend fun load(path: String): String {
        val lock = synchronized(reads) { reads.getOrPut(path) { Mutex() } }
        return lock.withLock {
            pictures.get(path) ?: try {
                session.avatar(path)
                    .also { pictures.put(path, it) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (error is PageFailure && error.code == "HTTP_404") pictures.put(path, "")
                ""
            }
        }
    }
}

/** The pictures of one page. The person's own is fetched again when they replaced it, at the same path. */
@Composable
internal fun rememberPictures(session: PageSession, renewal: Any? = null): TranscriptPictures =
    remember(session, renewal, LocalPagePalette.current["userPhotoRevision"]) { TranscriptPictures(session) }

internal val LocalTranscriptPictures = staticCompositionLocalOf<TranscriptPictures?> { null }

internal fun personPicturePaths(identity: JSONObject?, userId: String): List<String> = buildList {
    val id = segment(identity?.id.orEmpty().ifBlank { userId })
    val sub = segment(identity?.text("uoaSub").orEmpty())
    if (id.isNotEmpty()) add("/api/v1/identity/users/$id/avatar")
    if (sub.isNotEmpty()) add("/api/v1/identity/team/members/$sub/avatar")
    addAll(attachmentPicturePaths(identity))
}

internal fun agentPicturePaths(identity: JSONObject?, viewer: String): List<String> {
    val hidden = listOf("personalAssistantPrincipalId", "onBehalfOfUserId").any {
        val owner = identity?.text(it).orEmpty()
        owner.isNotEmpty() && owner != viewer
    }
    return if (hidden) emptyList() else attachmentPicturePaths(identity)
}

internal fun attachmentPicturePaths(identity: JSONObject?): List<String> {
    val attachment = segment(identity?.text("avatarAttachmentId").orEmpty())
    return listOfNotNull("/api/attachments/$attachment".takeIf { attachment.isNotEmpty() })
}

@Composable
internal fun rememberPersonPicture(cache: TranscriptPictures?, paths: List<String>): String = key(paths, cache) {
    produceState("") {
        if (cache != null) for (path in paths) {
            value = cache.load(path)
            if (value.isNotBlank()) break
        }
    }.value
}

/** A customer's picture, served by this server only; null leaves their initials. */
@Composable
internal fun rememberCustomerFace(cache: TranscriptPictures, path: String): Painter? =
    menuPicture(rememberPersonPicture(cache, listOfNotNull(path.takeIf { it.startsWith("/api/") })))

@Composable
internal fun TranscriptAvatar(
    session: PageSession, label: String, identity: JSONObject?, isAgent: Boolean, userId: String,
    size: NessieAvatarSize = NessieAvatarSize.Md,
) {
    val cache = LocalTranscriptPictures.current
    val paths = if (isAgent) agentPicturePaths(identity, session.route.user) else personPicturePaths(identity, userId)
    key(paths, cache) {
        val picture = rememberPersonPicture(cache, paths)
        val status = LocalAgentAvailability.current?.takeIf { isAgent && identity?.id == it.agent }
        NessieAvatar(label, image = menuPicture(picture), icon = if (isAgent) NessieIconName.Bot else null,
            modifier = if (status == null) Modifier else Modifier.semantics { stateDescription = status.label },
            presence = status?.presence,
            shape = if (isAgent) NessieAvatarShape.Tile else NessieAvatarShape.Circle, size = size)
    }
}

@Composable
internal fun TranscriptReplies(
    session: PageSession, message: JSONObject, onClick: () -> Unit, agents: List<JSONObject> = emptyList(),
    people: Map<String, JSONObject> = emptyMap(),
) {
    val count = message.optInt("replyCount")
    val unread = message.optInt("unreadReplyCount")
    val participants = message.cardStrings("replyParticipantIds").filter(String::isNotBlank).distinct().take(5)
    NessieReplySummary(session.copy(if (count == 1) "conversation.oneReply" else "%lld replies", count), onClick,
        unread = unread, unreadLabel = if (unread > 0) session.copy("%lld unread", unread) else null,
        detail = parseTime(message.text("lastReplyAt"))?.let {
            session.copy("Last reply %@", DateUtils.getRelativeTimeSpanString(it.time).toString())
        },
        participants = if (participants.isEmpty()) null else {
            @Composable {
                Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
                    for (id in participants) {
                        val agent = agents.firstOrNull { it.id == id }
                        val identity = agent ?: people[id]
                        TranscriptAvatar(session, identity?.conversationLabel().orEmpty().ifBlank { "?" },
                            identity, agent != null, id, NessieAvatarSize.Xs)
                    }
                }
            }
        })
}
