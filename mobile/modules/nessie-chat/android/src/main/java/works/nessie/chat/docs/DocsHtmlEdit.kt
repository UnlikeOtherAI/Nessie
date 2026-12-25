package works.nessie.chat

/** One saved state of a file. Version numbers order what was published, draft revisions order edits. */
internal data class DocsFileRevision(
    val id: String,
    /** 0 where the server named none. */
    val number: Int,
    val draft: Int,
) {
    val key: String get() = "$id:$draft"

    fun isOlderThan(other: DocsFileRevision): Boolean {
        if (id != other.id) {
            if (number == 0 || other.number == 0) return false
            if (number != other.number) return number < other.number
        }
        return draft < other.draft
    }
}

/**
 * One upload: these words over that state. [seal] ends the sitting, [review] names the state a conflict was settled
 * against.
 */
internal data class DocsHtmlUpload(
    val text: String, val base: DocsFileRevision, val seal: Boolean, val review: String?,
)

/**
 * The words of an HTML file while somebody edits them, by the web's rules (`html-session.ts`, `html-merge.ts`,
 * `useHtmlAutosave.ts`): a version that arrives is taken at once and unsaved words go on top of it. Where both changed
 * the same stretch the person's words are held, and saving waits until they have looked at the newer ones. The same
 * rules live in ios/Docs/DocsHTMLEdit.swift.
 */
internal data class DocsHtmlEdit(
    /** The newest state this screen knows, and its words. */
    val head: DocsFileRevision,
    val saved: String,
    /** The words as they are on screen. */
    val draft: String = saved,
    /** The person's words that met somebody else's in one place. */
    val held: String? = null,
    /** What they had written over the newer words when yet another version arrived. */
    val heldAgain: String? = null,
    private val reviewed: String? = null,
    /** The open version this sitting wrote, which leaving the file seals. */
    private val open: String? = null,
    private val passed: Set<String> = emptySet(),
) {
    /** There are words to save, and nothing stands in their way. */
    val isWaiting: Boolean get() = held == null && draft != saved

    /** The state a person has looked at since their words were held, once they have. */
    val review: String? get() = reviewed.takeIf { held != null && it == head.key }

    /** Words the server does not have. */
    val unsaved: String? get() = held ?: draft.takeIf { it != saved }

    /** Whether the words of this state are worth reading: a list may still name one that was passed. */
    fun wants(revision: DocsFileRevision): Boolean =
        revision.key != head.key && revision.key !in passed && !revision.isOlderThan(head)

    fun arrive(revision: DocsFileRevision, text: String): DocsHtmlEdit {
        if (!wants(revision)) return this
        val moved = movedTo(revision).copy(reviewed = if (held == null) reviewed else null)
        if (saved == text) return moved
        val next = if (draft == saved) text else merged(saved, draft, text)
        return when {
            next != null -> moved.copy(saved = text, draft = next)
            held == null -> moved.copy(saved = text, draft = text, held = draft)
            else -> moved.copy(saved = text, draft = text, heldAgain = draft)
        }
    }

    fun type(text: String): DocsHtmlEdit = copy(draft = text, reviewed = if (held == null) reviewed else head.key)

    /** Words this device kept from an earlier sitting. [moved] when the file has changed since they were written. */
    fun restore(words: String, moved: Boolean): DocsHtmlEdit = when {
        words == draft || held != null -> this
        moved -> copy(held = words)
        else -> copy(draft = words)
    }

    /** What to send now, if anything. */
    fun upload(seal: Boolean = false, review: String? = null): DocsHtmlUpload? {
        val ready = if (review == null) held == null else held != null && review == head.key
        if (!ready || (draft == saved && !(seal && open == head.key))) return null
        return DocsHtmlUpload(draft, head, seal, review)
    }

    /** A review that ends on the newer words settles the conflict without a save. */
    fun agreeing(review: String?): DocsHtmlEdit =
        if (review != null && held != null && review == head.key && draft == saved) settled() else this

    fun stored(upload: DocsHtmlUpload, revision: DocsFileRevision): DocsHtmlEdit {
        if (revision.isOlderThan(head)) return this
        val before = if (upload.review != null && upload.review == head.key) settled() else this
        return before.movedTo(revision)
            .copy(saved = upload.text, open = if (upload.seal) null else revision.key)
    }

    private fun movedTo(revision: DocsFileRevision): DocsHtmlEdit =
        copy(head = revision, passed = if (revision.key == head.key) passed else passed + head.key)

    private fun settled() = copy(held = null, heldAgain = null, reviewed = null)

    companion object {
        /**
         * Two changes to one text put together, each read as the one stretch it replaced. Null when they meet: there
         * is no telling whose words should stand.
         */
        fun merged(base: String, mine: String, theirs: String): String? {
            if (mine == theirs) return theirs
            val own = Stretch.of(base, mine) ?: return theirs
            val other = Stretch.of(base, theirs) ?: return mine
            val (first, second) = if (own.start <= other.start) own to other else other to own
            if (first.end >= second.start) return null
            return base.substring(0, first.start) + first.insert + base.substring(first.end, second.start) +
                second.insert + base.substring(second.end)
        }
    }

    /** The one stretch a change replaced, between the longest start and the longest end that stayed. */
    private class Stretch(val start: Int, val end: Int, val insert: String) {
        companion object {
            fun of(base: String, next: String): Stretch? {
                if (base == next) return null
                val limit = minOf(base.length, next.length)
                var head = 0
                while (head < limit && base[head] == next[head]) head++
                var tail = 0
                while (tail < limit - head && base[base.length - 1 - tail] == next[next.length - 1 - tail]) tail++
                return Stretch(head, base.length - tail, next.substring(head, next.length - tail))
            }
        }
    }
}
