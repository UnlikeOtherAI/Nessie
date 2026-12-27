package works.nessie.progress

import android.content.Context
import android.content.SharedPreferences

/**
 * The newest state seen of each live progress. Firebase does not keep messages in order, and one that was on its way
 * when the person dismissed the notification must not bring it back: a dismissal counts as newer than any state.
 */
internal class LiveProgressSeen(saved: String?) {
    private val revisions = LinkedHashMap<String, Long>()

    init {
        saved?.split(' ')?.forEach { entry ->
            val revision = entry.substringAfter('=', "").toLongOrNull()
            if (revision != null) revisions[entry.substringBefore('=')] = revision
        }
    }

    fun isDismissed(key: String): Boolean = revisions[key] == DISMISSED

    /** False for a state older than the one that is shown. */
    fun advance(key: String, revision: Long): Boolean {
        if (revision < (revisions[key] ?: 0)) return false
        keep(key, revision)
        return true
    }

    fun dismiss(key: String) = keep(key, DISMISSED)

    fun dismissAll() = revisions.keys.toList().forEach(::dismiss)

    private fun keep(key: String, revision: Long) {
        // The one that moved last is the last to be forgotten.
        revisions.remove(key)
        revisions[key] = revision
        while (revisions.size > KEPT) revisions.remove(revisions.keys.first())
    }

    fun saved(): String = revisions.entries.joinToString(" ") { "${it.key}=${it.value}" }

    private companion object {
        const val DISMISSED = Long.MAX_VALUE
        const val KEPT = 40
    }
}

/** What the notification's own parts keep between messages; the app may not be running at any of them. */
internal object LiveProgressMemory {
    private const val API_ORIGIN = "api-origin"
    private const val SEEN = "seen"

    private fun storage(context: Context): SharedPreferences =
        context.getSharedPreferences("nessie-live-progress", Context.MODE_PRIVATE)

    fun apiOrigin(context: Context): String? = storage(context).getString(API_ORIGIN, null)

    fun keepApiOrigin(context: Context, origin: String) =
        storage(context).edit().putString(API_ORIGIN, origin).apply()

    @Synchronized
    fun <T> seen(context: Context, work: (LiveProgressSeen) -> T): T {
        val storage = storage(context)
        val seen = LiveProgressSeen(storage.getString(SEEN, null))
        return work(seen).also { storage.edit().putString(SEEN, seen.saved()).apply() }
    }
}
