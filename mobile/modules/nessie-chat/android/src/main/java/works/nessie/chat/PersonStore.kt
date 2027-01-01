package works.nessie.chat

import android.content.Context
import android.content.SharedPreferences
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/** One kind of file. Its name is also the folder an earlier version of the app kept that kind in, for everybody. */
internal enum class PersonShelf(val folder: String) {
    ClientDrafts("client-drafts"),
    Documents("doc-drafts"),
    FinanceOperations("finance-operations"),
    Receipts("finance-receipts"),
    Invoices("finance-invoice-drafts"),
    Calls("calls"),
    HomeWidgets("home-widgets"),
}

/** A preference file. Every key in it that is about a person has their id in it. */
internal enum class PersonPreferences(val file: String) {
    Messages("nessie-conversation-drafts"),
    Menu("channels-layout"),
    Inbox("clients-inbox"),
    TicketDestinations("ticket-destinations"),
    TicketShortlists("ticket-shortlists"),
    TableFooters("nessie-tables-grid-layout"),
    TableWidths("nessie-tables-grid-widths"),
    FinancePending("finance-pending"),
    BrowserMiniatures("nessie.browserPip"),
    DevReports("dev-ci"),
    ReleaseNotes("nessie-release-notes"),
    VoiceInstallations("voice-installations"),
    WorkflowDrafts("nessie-workflow-designer"),
    AdminAgents("nessie-admin-agents"),
    HomeWidgets("nessie-home-widgets"),
}

/** The person has left. A screen that closes after them has nothing to write any more. */
internal class PersonLeft : IOException("This person has left the device")

/**
 * What a person wrote and did not send, and what the server has not confirmed: one folder per person, so that all of
 * it goes with them and the device's other accounts keep theirs.
 */
internal class PersonFiles(private val root: File) {
    private val people = File(root, "people")
    private val departed = mutableSetOf<String>()

    /**
     * A file of this person's. What an earlier version kept of it for everybody moves in here first; without that
     * move it stays unread, as after a new installation, until [forget] removes it.
     */
    fun item(
        name: String, shelf: PersonShelf, user: String, earlier: File = File(root, "${shelf.folder}/$name"),
    ): File {
        val item = File(folder(user), "${shelf.folder}/$name")
        if (earlier.exists() && !item.exists() && isHere(user)) {
            item.parentFile?.mkdirs()
            earlier.renameTo(item)
        }
        return item
    }

    /** Call it before every write of an [item]. */
    fun open(item: File, user: String) {
        if (!isHere(user)) throw PersonLeft()
        val place = requireNotNull(item.parentFile)
        if (!place.isDirectory && !place.mkdirs()) throw IOException("The person's folder could not be made")
    }

    /** Everybody's files of one kind, for the Home Screen, which shows them whoever has Nessie open. */
    fun everybody(shelf: PersonShelf): List<File> = people.listFiles().orEmpty()
        .flatMap { File(it, shelf.folder).listFiles().orEmpty().toList() }

    @Synchronized fun arrived(user: String) { departed.remove(user) }

    /** Whose an earlier version's files are cannot be told, so those go as well. */
    fun forget(user: String) {
        if (user.isEmpty()) return
        leave(user)
        val unnamed = root.listFiles { file ->
            file.isFile && (file.name.startsWith("client-") || file.name.startsWith("voice-"))
        }.orEmpty()
        val places = listOf(folder(user)) + PersonShelf.entries.map { File(root, it.folder) } + unnamed
        remove(places)
    }

    @Synchronized private fun leave(user: String) { departed += user }

    @Synchronized fun isHere(user: String) = user.isNotEmpty() && user !in departed

    private fun folder(user: String) = File(people, digest(user))

    companion object {
        fun digest(value: String) = MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray()).joinToString("") { "%02x".format(it) }

        /** One that cannot go does not keep the rest. */
        fun remove(places: List<File>) {
            val left = places.filter { it.exists() && !it.deleteRecursively() }
            if (left.isNotEmpty()) throw IOException("${left.size} of a person's files could not be removed")
        }
    }
}

/**
 * Everything a person leaves on this device outside their session. `scripts/lint-person-stores.mjs` fails when
 * something is kept in a place that is on neither list above.
 */
internal object PersonStore {
    @Volatile private var opened: PersonFiles? = null

    fun files(context: Context): PersonFiles = opened ?: synchronized(this) {
        opened ?: PersonFiles(context.noBackupFilesDir).also { opened = it }
    }

    fun preferences(context: Context, kind: PersonPreferences): SharedPreferences =
        context.getSharedPreferences(kind.file, Context.MODE_PRIVATE)

    /** The key of something this person chose, in a file whose keys an earlier version did not name anybody in. */
    fun key(route: PageRoute, name: String) = "${route.user}/$name"

    /** False for a screen that closes after its person has left. */
    fun isHere(user: String) = opened?.isHere(user) ?: true

    /** The person has left this device. */
    fun forget(context: Context, user: String) {
        if (user.isEmpty()) return
        for (kind in PersonPreferences.entries) {
            val kept = preferences(context, kind)
            val edit = kept.edit()
            kept.all.keys.filter { user in it || kind.isUnnamed(it) }.forEach(edit::remove)
            check(edit.commit()) { "What a person chose could not be removed" }
        }
        // The order of a person's mailboxes has a file of its own, with their id in its name.
        File(context.applicationInfo.dataDir, "shared_prefs").list().orEmpty().filter { user in it }
            .forEach { context.deleteSharedPreferences(it.removeSuffix(".xml")) }
        files(context).forget(user)
        // Opened attachments, recordings, pictures. The system empties this folder too, and nothing misses it.
        PersonFiles.remove(context.cacheDir.listFiles().orEmpty().toList())
    }

    /** Keys of earlier versions that do not say whose they are. */
    private fun PersonPreferences.isUnnamed(key: String) = when (this) {
        PersonPreferences.BrowserMiniatures -> key == "choices"
        PersonPreferences.TicketShortlists, PersonPreferences.TableFooters, PersonPreferences.FinancePending ->
            '/' !in key
        else -> false
    }
}
