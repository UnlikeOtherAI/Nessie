package works.nessie.chat

/**
 * A phone loses its signal often, and a computer misses an answer now and then. What was read last stays in use for a
 * moment while it is asked for again, so the page does not change under the reader.
 */
internal class DevGrace {
    private var since: Long? = null

    /** Whether what was read last still stands after another miss. */
    fun covers(now: Long): Boolean = now - (since ?: now.also { since = it }) < MILLIS

    fun end() {
        since = null
    }

    companion object {
        const val MILLIS = 10_000L
    }
}
