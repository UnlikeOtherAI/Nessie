package works.nessie.chat

import android.content.Context
import android.net.Uri
import android.view.ViewGroup
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.lang.ref.WeakReference

/**
 * The Nessie Family app as one native view. React Native mounts it and hands it only what the
 * app's shell knows: where the API is, this installation's push address, and a link or an alert
 * the system opened the app with. Everything a person sees is drawn here; none of it is a web
 * page, and the only browser step is the sign-in page. Kept in step with `NessieFamilyModule.swift`.
 */
class NessieFamilyModule : Module() {
    private var shown = WeakReference<FamilyAppView>(null)

    override fun definition() = ModuleDefinition {
        Name("NessieFamily")
        // The browser hands the sign-in, or a consent, back to the app by its own address.
        OnNewIntent { intent -> intent.data?.let { shown.get()?.returned(it) } }
        OnActivityEntersForeground { shown.get()?.resumed() }
        View(FamilyAppView::class) {
            // Told when somebody signs in or out, so the app asks for alerts only once there is
            // somebody to alert.
            Events("onSession")
            Prop("endpoint") { view: FamilyAppView, origin: String ->
                shown = WeakReference(view)
                view.start(origin)
            }
            Prop("device") { view: FamilyAppView, fields: Map<String, String>? -> view.register(fields) }
            // `serial` tells two openings of the same address apart.
            Prop("link") { view: FamilyAppView, link: Map<String, String>? ->
                view.open(link?.get("path").orEmpty(), link?.get("serial").orEmpty())
            }
        }
    }
}

class FamilyAppView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
    override val shouldUseAndroidLayout = true

    private val onSession by EventDispatcher()
    private var scope: CoroutineScope? = null
    private var host by mutableStateOf<FamilyHost?>(null)
    private var origin = ""
    private var device: FamilyDevice? = null
    private var opened = ""
    /** A link that arrived before the app knew where Nessie is. */
    private var asked: String? = null

    init {
        val page = ComposeView(context)
        addView(page, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        page.setContent { host?.let { current -> key(current) { FamilyApp(current) } } }
    }

    // Expo posts a second measurement after React changes the view bounds; the host may be
    // detached by then, and measuring the child would create a composition without a window.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        if (!isAttachedToWindow) {
            setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
            return
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        requestLayout()
    }

    internal fun start(origin: String) {
        val endpoint = origin.toHttpUrlOrNull() ?: return
        if (origin == this.origin) return
        this.origin = origin
        scope?.cancel()
        host?.retire()
        val running = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        scope = running
        val next = FamilyHost(context, endpoint, running) { page ->
            appContext.currentActivity?.browse(page) == true
        }
        next.onSession = { signedIn -> onSession(mapOf("signedIn" to signedIn)) }
        next.device = device
        next.link = asked
        asked = null
        host = next
        next.account.start()
        // The app was started again by the address the sign-in page came back with.
        appContext.currentActivity?.intent?.data?.let(next::returned)
    }

    internal fun register(fields: Map<String, String>?) {
        device = FamilyDevice.of(fields)
        host?.device = device
    }

    internal fun open(path: String, serial: String) {
        if (path.isEmpty() || serial == opened) return
        opened = serial
        val current = host
        if (current == null) asked = path else current.link = path
    }

    internal fun returned(address: Uri) { host?.returned(address) }

    internal fun resumed() { host?.resumed() }
}
