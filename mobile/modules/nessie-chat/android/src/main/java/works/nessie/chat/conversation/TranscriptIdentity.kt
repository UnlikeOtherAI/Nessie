package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import works.nessie.ui.*

/** Coalesce portrait reads in one transcript. Never share authenticated bytes across grants. */
internal class TranscriptPictures(private val session: PageSession) {
    private val reads = mutableMapOf<String, Mutex>()
    private val pictures = object : android.util.LruCache<String, String>(4 * 1024 * 1024) {
        override fun sizeOf(key: String, value: String) = value.length.coerceAtLeast(1)
    }

    suspend fun load(path: String): String {
        val lock = synchronized(reads) { reads.getOrPut(path) { Mutex() } }
        return lock.withLock {
            pictures.get(path) ?: try {
                session.avatar(path).also { pictures.put(path, it) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (error is PageFailure && error.code == "HTTP_404") pictures.put(path, "")
                ""
            }
        }
    }
}

internal val LocalTranscriptPictures = staticCompositionLocalOf<TranscriptPictures?> { null }

internal fun personPicturePaths(identity: JSONObject?, userId: String): List<String> = buildList {
    val id = segment(identity?.id.orEmpty().ifBlank { userId })
    val sub = segment(identity?.text("uoaSub").orEmpty())
    val attachment = segment(identity?.text("avatarAttachmentId").orEmpty())
    if (id.isNotEmpty()) add("/api/v1/identity/users/$id/avatar")
    else if (sub.isNotEmpty()) add("/api/v1/identity/team/members/$sub/avatar")
    if (attachment.isNotEmpty()) add("/api/attachments/$attachment")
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

@Composable
internal fun TranscriptAvatar(
    session: PageSession, label: String, identity: JSONObject?, isAgent: Boolean, userId: String,
    size: NessieAvatarSize = NessieAvatarSize.Md,
) {
    val cache = LocalTranscriptPictures.current
    val attachment = segment(identity?.text("avatarAttachmentId").orEmpty())
    val hidden = isAgent && listOf("personalAssistantPrincipalId", "onBehalfOfUserId").any {
        val owner = identity?.text(it).orEmpty()
        owner.isNotEmpty() && owner != session.route.user
    }
    val paths = if (!isAgent) personPicturePaths(identity, userId)
        else listOfNotNull("/api/attachments/$attachment".takeIf { !hidden && attachment.isNotEmpty() })
    key(paths, cache) {
        val picture = rememberPersonPicture(cache, paths)
        NessieAvatar(label, image = menuPicture(picture), icon = if (isAgent) NessieIconName.Bot else null,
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
