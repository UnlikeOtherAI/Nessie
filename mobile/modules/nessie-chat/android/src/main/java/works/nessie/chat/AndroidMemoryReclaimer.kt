package works.nessie.chat

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.os.Handler
import android.os.Looper
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Coordinates native, image, HTTP, and JS memory reclamation when Android signals
 * backgrounding (`TRIM_MEMORY_UI_HIDDEN`) or memory pressure (`onTrimMemory` / `onLowMemory`).
 */
internal object AndroidMemoryReclaimer : ComponentCallbacks2 {
    private val main = Handler(Looper.getMainLooper())
    private val connectionTrimmers = CopyOnWriteArrayList<() -> Unit>()
    @Volatile private var appContext: Context? = null
    @Volatile private var emitToJs: ((Int) -> Unit)? = null
    @Volatile private var registered = false
    @Volatile private var lastSettledKey: String? = null

    fun register(context: Context, onJsTrim: (Int) -> Unit) {
        val app = context.applicationContext
        appContext = app
        emitToJs = onJsTrim
        if (!registered) {
            registered = true
            app.registerComponentCallbacks(this)
            main.removeCallbacks(startupTrim)
            main.postDelayed(startupTrim, 3_500L)
        }
    }

    fun unregister() {
        emitToJs = null
        val app = appContext
        if (registered && app != null) {
            registered = false
            runCatching { app.unregisterComponentCallbacks(this) }
        }
        appContext = null
        lastSettledKey = null
        main.removeCallbacksAndMessages(null)
    }

    /** Reclaims one-time startup/sign-in allocation garbage and prefetched vdex/apk pages once per session. */
    fun scheduleSettledTrim(key: String) {
        if (key.isEmpty() || lastSettledKey == key) return
        lastSettledKey = key
        main.removeCallbacks(startupTrim)
        main.postDelayed(startupTrim, 4_500L)
    }

    fun registerConnectionTrimmer(trimmer: () -> Unit): () -> Unit {
        connectionTrimmers.add(trimmer)
        return { connectionTrimmers.remove(trimmer) }
    }

    fun isLowMemoryDevice(context: Context): Boolean {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
        if (am.isLowRamDevice) return true
        val info = ActivityManager.MemoryInfo()
        am.getMemoryInfo(info)
        return info.totalMem in 1L..(3L * 1024L * 1024L * 1024L)
    }

    override fun onConfigurationChanged(newConfig: Configuration) = Unit

    @Deprecated("Deprecated in Android API 34")
    override fun onLowMemory() {
        trim(ComponentCallbacks2.TRIM_MEMORY_COMPLETE)
    }

    override fun onTrimMemory(level: Int) {
        trim(level)
    }

    fun trim(level: Int) {
        if (level < ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE) return
        val background = level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN
        val severe = level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND ||
            level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL

        // Notify JS first so React unmounts hidden Compose layers and clears JS caches.
        runCatching { emitToJs?.invoke(level) }

        NativeReadCache.shared.trimMemory()
        PageReadCache.trimMemory()
        DevSnapshots.trimMemory()
        PageCopy.trimMemory(evictCore = background || severe)
        TranscriptPicturesRegistry.trimAll()
        AvatarBitmapCache.clear()
        clearInstalledReleaseCache()
        if (background || severe) {
            OutboxStore.trimMemory()
            ShakeReport.forgetAll()
        }
        evictReadingImageConnections()
        for (trimmer in connectionTrimmers) runCatching { trimmer() }
        clearFrescoMemoryCaches()
        purgeNativeHeap()

        // React Native's ReactInstance ignores TRIM_MEMORY_UI_HIDDEN (level 20).
        // After JS has dropped hidden views and cached closures, ask ReactHost's
        // MemoryPressureRouter to collect Hermes garbage, then ask ART and Scudo
        // to return freed dirty pages to the OS.
        if (background || severe) {
            main.removeCallbacks(delayedGc)
            main.removeCallbacks(delayedNativePurge)
            main.postDelayed(delayedGc, 200L)
            main.postDelayed(delayedNativePurge, 900L)
        }
    }

    private val startupTrim = Runnable {
        Thread {
            runCatching { Runtime.getRuntime().gc() }
            purgeNativeHeap()
            trimReadOnlyMappings()
        }.apply { isDaemon = true; start() }
    }

    private val delayedGc = Runnable {
        triggerHermesMemoryPressure(appContext)
    }

    private val delayedNativePurge = Runnable {
        Thread {
            runCatching { Runtime.getRuntime().gc() }
            purgeNativeHeap()
            trimReadOnlyMappings()
        }.apply { isDaemon = true; start() }
    }

    private fun purgeNativeHeap() {
        runCatching {
            val helper = Class.forName("expo.modules.nessieimmersive.NessieMemoryTrim")
            helper.getMethod("purgeNativeHeap").invoke(null)
        }
    }

    private fun trimReadOnlyMappings() {
        runCatching {
            val helper = Class.forName("expo.modules.nessieimmersive.NessieMemoryTrim")
            helper.getMethod("trimReadOnlyMappings").invoke(null)
        }
    }

    private fun clearFrescoMemoryCaches() {
        runCatching {
            val fresco = Class.forName("com.facebook.drawee.backends.pipeline.Fresco")
            val initialized = fresco.getMethod("hasBeenInitialized").invoke(null) as? Boolean ?: false
            if (!initialized) return
            val pipeline = fresco.getMethod("getImagePipeline").invoke(null) ?: return
            pipeline.javaClass.getMethod("clearMemoryCaches").invoke(pipeline)
        }
    }

    private fun triggerHermesMemoryPressure(context: Context?) {
        if (context == null) return
        runCatching {
            val reactHost = context.javaClass.getMethod("getReactHost").invoke(context) ?: return
            val router = reactHost.javaClass.getMethod("getMemoryPressureRouter").invoke(reactHost) ?: return
            router.javaClass.getMethod("onTrimMemory", Int::class.javaPrimitiveType)
                .invoke(router, ComponentCallbacks2.TRIM_MEMORY_COMPLETE)
        }
    }
}
