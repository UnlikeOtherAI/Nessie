package works.nessie.chat

import java.util.UUID
import kotlinx.coroutines.CancellationException

/** A missing receipt must leave the draft intact even if the server already saved the ticket. */
internal suspend fun confirmedTicketId(send: suspend () -> String): String {
    try {
        val id = send()
        require(UUID.fromString(id).toString().equals(id, ignoreCase = true))
        return id
    } catch (error: Exception) {
        if (error is CancellationException || error.refusedDefinitively ||
            error.refusalCode == "UOA_AUTHORIZATION_UNAVAILABLE") throw error
        throw PageFailure("TICKET_CREATE_UNCONFIRMED")
    }
}
