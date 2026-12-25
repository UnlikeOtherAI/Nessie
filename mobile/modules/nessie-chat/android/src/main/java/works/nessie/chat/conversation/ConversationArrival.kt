package works.nessie.chat

/**
 * The one conversation or reply thread the reader is on the way to in order to
 * write: its composer takes the keyboard once, on arrival.
 */
internal object ConversationArrival {
    private var expected: String? = null

    fun expect(destination: String) { expected = destination }

    fun take(destination: String): Boolean = (expected == destination).also { if (it) expected = null }
}
