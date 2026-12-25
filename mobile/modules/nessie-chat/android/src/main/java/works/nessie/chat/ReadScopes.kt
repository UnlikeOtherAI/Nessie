package works.nessie.chat

import android.content.Context
import java.io.File

/** Whose reads this device may hold. Every reader, writer and wipe spells a scope the same way. */
internal object ReadScopes {
    fun of(origin: String, user: String, organization: String, team: String) =
        listOf(origin, user, organization, team).joinToString("|")

    fun of(route: PageRoute) = of(route.origin, route.user, route.organization, route.team)

    /** Before a wipe too: reads an earlier run of the app left are only reached through the folder. */
    fun open(context: Context) =
        NativeReadCache.shared.configureDiskRoot(File(context.noBackupFilesDir, "nessie-read-cache-v1"))

    /** The teams of the person who is signed in. Without a team nothing may be held. */
    fun keep(context: Context, origin: String, user: String, teams: List<Map<String, String>>) {
        open(context)
        NativeReadCache.shared.keepOnly(teams.map {
            of(origin, user, it.getValue("organizationId"), it.getValue("teamId"))
        }.toSet())
    }

    /** The server refused this session for good, so what it had read goes from memory and disk. */
    fun refuse(route: PageRoute?) {
        route?.let { NativeReadCache.shared.retireScope(of(it), it.generation) }
    }
}
