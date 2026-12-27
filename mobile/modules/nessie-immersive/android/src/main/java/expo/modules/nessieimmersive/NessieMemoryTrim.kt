package expo.modules.nessieimmersive

import java.util.concurrent.atomic.AtomicBoolean

/**
 * Configures Android Bionic's Scudo native allocator for prompt page return,
 * purges native heap caches, and releases cold read-only APK/vdex readahead
 * pages when invoked by `AndroidMemoryReclaimer`.
 */
object NessieMemoryTrim {
  private val configured = AtomicBoolean(false)
  private val loaded: Boolean = runCatching {
    System.loadLibrary("nessie_memtrim")
    true
  }.getOrDefault(false)

  @JvmStatic
  fun configureScudo() {
    if (!loaded || !configured.compareAndSet(false, true)) return
    runCatching { nativeConfigureScudo() }
  }

  @JvmStatic
  fun purgeNativeHeap(): Boolean {
    if (!loaded) return false
    return runCatching { nativePurgeHeap() }.getOrDefault(false)
  }

  @JvmStatic
  fun trimReadOnlyMappings(): Long {
    if (!loaded) return 0L
    return runCatching { nativeTrimReadOnlyMappings() }.getOrDefault(0L)
  }

  @JvmStatic
  private external fun nativeConfigureScudo(): Boolean

  @JvmStatic
  private external fun nativePurgeHeap(): Boolean

  @JvmStatic
  private external fun nativeTrimReadOnlyMappings(): Long
}
