package works.nessie.chat

import java.util.UUID
import kotlinx.coroutines.CancellationException

/** Cached names can be visible while their availability is still being checked. */
internal fun ticketDestinationReady(projects: Read<*>, boards: Read<*>): Boolean =
    !projects.loading && !projects.failed && projects.value != null &&
        !boards.loading && !boards.failed && boards.value != null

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
