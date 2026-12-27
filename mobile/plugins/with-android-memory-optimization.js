const fs = require('node:fs')
const path = require('node:path')
const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withMainApplication,
  withProjectBuildGradle,
} = require('expo/config-plugins')

const TOOLS_NS = 'http://schemas.android.com/tools'
const PROGUARD_MARKER = '# --- Nessie Android memory optimization (R8 keep rules) ---'
const GRADLE_MARKER = '// --- Nessie Android memory optimization ---'
const SHERPA_REPO_MARKER = '// --- Nessie Android memory optimization (Sherpa Maven repository) ---'
const PROCESS_GUARD_MARKER = '// Secondary processes (such as :kelpie) skip React Native startup.'

// Providers that either belong in :kelpie or eagerly boot disabled native SDKs in the main process.
const REMOVED_PROVIDERS = [
  'io.sentry.android.core.SentryInitProvider',
  'io.sentry.android.core.SentryPerformanceProvider',
  'io.sentry.android.ndk.SentryNdkPreloadProvider',
]
const KELPIE_DOWNLOAD_PROVIDER = 'com.kelpie.browser.browser.DownloadFileProvider'
const STARTUP_PROVIDER = 'androidx.startup.InitializationProvider'
const WORKMANAGER_INITIALIZER = 'androidx.work.WorkManagerInitializer'

// Native libraries never used on Android (FFmpeg/archive/C-API/RN-wrapper from sherpa, Sentry NDK, MMKV).
const EXCLUDED_JNI_LIBS = [
  '**/libsherpa-onnx-c-api.so',
  '**/libsherpa-onnx-cxx-api.so',
  '**/libonnxruntime4j_jni.so',
  '**/libsherpaonnx.so',
  '**/libavcodec.so',
  '**/libavformat.so',
  '**/libavutil.so',
  '**/libavfilter.so',
  '**/libswresample.so',
  '**/libshine.so',
  '**/libopus.so',
  '**/libarchive.so',
  '**/libzstd.so',
  '**/libmmkv.so',
  '**/libsentry.so',
  '**/libsentry-android.so',
  '**/libsentry-tm-perf-logger.so',
]

// Dead desktop screenshots and license CSVs bundled by third-party libraries.
const IGNORED_ASSETS_PATTERN = [
  '!.svn', '!.git', '!.ds_store', '!*.scc', '!<dir>_*', '!CVS', '!thumbs.db', '!picasa.ini', '!*~',
  '!macos-start-page.png', '!desktop-3d-inspector.png', '!kelpie-mark-1024.png', '!kelpie-icon-1024.png',
  '!model_licenses', '!testModels',
].join(':')

const PROGUARD_RULES = `${PROGUARD_MARKER}
-repackageclasses 'o'
-allowaccessmodification
-keepattributes RuntimeVisibleAnnotations,Signature,InnerClasses,EnclosingMethod
# Preserve @kotlin.Metadata on explicitly kept Expo Record/Module/View classes (R8 strips it from non-kept classes).
-keep class kotlin.Metadata { *; }

# Preserve runtime-inspected Expo annotation interfaces so R8 full mode does not assume no proxy implementations.
-keep @interface expo.modules.kotlin.records.** { *; }
-keep @interface expo.modules.kotlin.services.** { *; }
-keep @interface expo.modules.core.interfaces.DoNotStrip { *; }
-keep class expo.modules.kotlin.records.RecordTypeConverter { *; }
-keep class expo.modules.kotlin.records.RecordTypeConverter$* { *; }

# Strip Kotlin null-check parameter-name strings and verbose/debug logs in release builds.
-assumenosideeffects class kotlin.jvm.internal.Intrinsics {
  public static void checkNotNullParameter(java.lang.Object, java.lang.String);
  public static void checkParameterIsNotNull(java.lang.Object, java.lang.String);
  public static void checkNotNullExpressionValue(java.lang.Object, java.lang.String);
  public static void checkExpressionValueIsNotNull(java.lang.Object, java.lang.String);
  public static void checkReturnedValueIsNotNull(java.lang.Object, java.lang.String);
  public static void checkFieldIsNotNull(java.lang.Object, java.lang.String);
}
-assumenosideeffects class android.util.Log {
  public static int v(...);
  public static int d(...);
  public static int i(...);
}

# Expo modules and views registered by reflection / autolinking.
-keep class * extends expo.modules.kotlin.modules.Module { *; }
-keep class * extends expo.modules.kotlin.views.ExpoView { *; }
-keep class works.nessie.chat.AndroidPagesModule { *; }
-keep class works.nessie.chat.AndroidPageView { *; }
-keep class works.nessie.chat.NessieChatModule { *; }
-keep class expo.modules.nessiedictation.DictationCore { *; }
-keep class expo.modules.nessiedictation.DictationKeyboard { *; }
-keep class expo.modules.nessiekelpie.** { *; }
-keep class works.nessie.session.** { *; }
# Each read of a page is kept in memory under the class of the code that asks for it (PageReadCache.kt). Renamed or
# merged, two reads would answer for each other, and what must not be kept could not be told by its name.
-keep,allowshrinking class works.nessie.chat.** extends kotlin.coroutines.jvm.internal.SuspendLambda
-keep class expo.modules.nessieimmersive.** { *; }

# Sherpa-ONNX Kotlin/JNI bridge (loaded lazily when dictation runs).
-keep class com.k2fsa.sherpa.onnx.** { *; }

# WebRTC JNI callbacks and peers.
-keep class org.webrtc.** { *; }

# Kelpie embedded browser JNI and kotlinx.serialization models (runs in :kelpie).
-keep class com.kelpie.browser.nativecore.** { *; }
-keep class com.kelpie.browser.native.** { *; }
-keep @kotlinx.serialization.Serializable class com.kelpie.browser.** { *; }
-keepclassmembers class com.kelpie.browser.** {
  *** Companion;
  kotlinx.serialization.KSerializer serializer(...);
}
-keep class com.kelpie.browser.**$$serializer { *; }

# AndroidSVG entry points used for avatar/icon rasterization.
-keep class com.caverock.androidsvg.SVG { public *; }
-keep class com.caverock.androidsvg.SVGParseException { *; }

# Memory reclaimer reflective trim hooks (Fresco image cache + RN ReactHost MemoryPressureRouter).
-keepclassmembers class com.facebook.drawee.backends.pipeline.Fresco {
  public static boolean hasBeenInitialized();
  public static com.facebook.imagepipeline.core.ImagePipeline getImagePipeline();
}
-keepclassmembers class com.facebook.imagepipeline.core.ImagePipeline {
  public void clearMemoryCaches();
}
-keepclassmembers class * implements com.facebook.react.ReactApplication {
  public com.facebook.react.ReactHost getReactHost();
}
-keepclassmembers interface com.facebook.react.ReactHost {
  public com.facebook.react.MemoryPressureRouter getMemoryPressureRouter();
}
-keepclassmembers class * implements com.facebook.react.ReactHost {
  public com.facebook.react.MemoryPressureRouter getMemoryPressureRouter();
}
-keepclassmembers class com.facebook.react.MemoryPressureRouter {
  public void onTrimMemory(int);
}

# Optional transitive references from Ktor/Netty/OkHttp/Kelpie AI Edge.
-dontwarn com.google.ai.edge.**
-dontwarn io.netty.**
-dontwarn io.ktor.**
-dontwarn org.slf4j.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn java.lang.invoke.**
-dontwarn javax.naming.**
-dontwarn java.lang.management.**
-dontwarn sun.misc.**
`

function trimManifestProviders(manifest) {
  manifest.manifest.$ = manifest.manifest.$ || {}
  if (!manifest.manifest.$['xmlns:tools']) manifest.manifest.$['xmlns:tools'] = TOOLS_NS
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest)
  application.provider = application.provider || []

  const upsertProvider = (name, attrs, metaData) => {
    let entry = application.provider.find(item => item?.$?.['android:name'] === name)
    if (!entry) {
      entry = { $: { 'android:name': name } }
      application.provider.push(entry)
    }
    Object.assign(entry.$, attrs)
    if (metaData) {
      entry['meta-data'] = entry['meta-data'] || []
      for (const meta of metaData) {
        const existing = entry['meta-data'].find(item => item?.$?.['android:name'] === meta['android:name'])
        if (existing) Object.assign(existing.$, meta)
        else entry['meta-data'].push({ $: meta })
      }
    }
  }

  for (const name of REMOVED_PROVIDERS) {
    upsertProvider(name, {
      'android:authorities': `\${applicationId}.${name.split('.').pop()}`,
      'tools:node': 'remove',
    })
  }
  upsertProvider(KELPIE_DOWNLOAD_PROVIDER, {
    'android:authorities': '${applicationId}.kelpie.downloads',
    'android:exported': 'false',
    'android:process': ':kelpie',
    'tools:replace': 'android:process',
  })
  upsertProvider(STARTUP_PROVIDER, {
    'android:authorities': '${applicationId}.androidx-startup',
    'android:exported': 'false',
    'tools:node': 'merge',
  }, [{
    'android:name': WORKMANAGER_INITIALIZER,
    'android:value': 'androidx.startup',
    'tools:node': 'remove',
  }])

  return manifest
}

function patchAppBuildGradle(contents) {
  const optimized = contents.replace(
    /getDefaultProguardFile\((['"])proguard-android\.txt\1\)/g,
    'getDefaultProguardFile($1proguard-android-optimize.txt$1)',
  )
  if (optimized.includes(GRADLE_MARKER)) return optimized
  const excludes = EXCLUDED_JNI_LIBS.map(item => `'${item}'`).join(', ')
  const block = `
${GRADLE_MARKER}
android {
    androidResources {
        ignoreAssetsPattern = '${IGNORED_ASSETS_PATTERN}'
    }
    packaging {
        jniLibs {
            excludes += [${excludes}]
            pickFirsts += ['**/libonnxruntime.so']
        }
        resources {
            excludes += [
                '**/*.dll',
                '**/*.jnilib',
                'META-INF/versions/9/OSGI-INF/MANIFEST.MF',
                'META-INF/services/reactor.blockhound.integration.BlockHoundIntegration',
            ]
        }
    }
}
`
  return `${optimized.trimEnd()}\n${block}`
}

function patchProjectBuildGradle(contents) {
  if (contents.includes(SHERPA_REPO_MARKER)) return contents
  const block = `
${SHERPA_REPO_MARKER}
allprojects {
    repositories {
        maven {
            url 'https://xdcobra.github.io/maven'
            content { includeGroup 'com.xdcobra.sherpa' }
        }
    }
}
subprojects { sub ->
    sub.pluginManager.withPlugin('org.jetbrains.kotlin.plugin.compose') {
        def ext = sub.extensions.findByName('composeCompiler')
        if (ext != null) {
            ext.includeSourceInformation.set(false)
            ext.includeTraceMarkers.set(false)
        }
    }
}
`
  return `${contents.trimEnd()}\n${block}`
}

function patchMainApplication(contents) {
  if (contents.includes(PROCESS_GUARD_MARKER)) return contents
  const superCall = 'super.onCreate()'
  const index = contents.indexOf(superCall)
  if (index === -1) return contents

  const processGuard = `${superCall}
    ${PROCESS_GUARD_MARKER}
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P &&
        android.app.Application.getProcessName() != packageName) {
      return
    }
    // Keep React Native NetworkingModule and Fresco off the system WebView CookieManager so
    // fetch() never loads Chromium (TrichromeLibrary ~15-25 MB PSS) into the main process.
    val nessieCookies = java.util.concurrent.ConcurrentHashMap<String, okhttp3.Cookie>()
    val nessiePool = okhttp3.ConnectionPool(4, 30, java.util.concurrent.TimeUnit.SECONDS)
    val nessieCookieJar = object : com.facebook.react.modules.network.CookieJarContainer {
      override fun setCookieJar(cookieJar: okhttp3.CookieJar) = Unit
      override fun removeCookieJar() { nessieCookies.clear() }
      override fun saveFromResponse(url: okhttp3.HttpUrl, incoming: List<okhttp3.Cookie>) {
        if (incoming.isEmpty()) return
        val now = System.currentTimeMillis()
        for (item in incoming) {
          val key = "\${item.domain}|\${item.path}|\${item.name}"
          if (item.expiresAt <= now) nessieCookies.remove(key) else nessieCookies[key] = item
        }
        if (nessieCookies.size > 64) {
          val iter = nessieCookies.entries.iterator()
          while (iter.hasNext()) {
            val entry = iter.next()
            if (entry.value.expiresAt <= now || nessieCookies.size > 64) iter.remove()
          }
        }
      }
      override fun loadForRequest(url: okhttp3.HttpUrl): List<okhttp3.Cookie> {
        val now = System.currentTimeMillis()
        return nessieCookies.values.filter { it.expiresAt > now && it.matches(url) }
      }
    }
    com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
      okhttp3.OkHttpClient.Builder()
        .connectTimeout(0, java.util.concurrent.TimeUnit.MILLISECONDS)
        .readTimeout(0, java.util.concurrent.TimeUnit.MILLISECONDS)
        .writeTimeout(0, java.util.concurrent.TimeUnit.MILLISECONDS)
        .connectionPool(nessiePool)
        .cookieJar(nessieCookieJar)
        .build()
    }`
  return `${contents.slice(0, index)}${processGuard}${contents.slice(index + superCall.length)}`
}

function enableR8FullMode(properties) {
  const key = 'android.enableR8.fullMode'
  const filtered = properties.filter(item => item.type !== 'property' || item.key !== key)
  return [...filtered, { type: 'property', key, value: 'true' }]
}

function appendProguardRules(contents) {
  if (contents.includes(PROGUARD_MARKER)) return contents
  return `${contents.trimEnd()}\n\n${PROGUARD_RULES}`
}

module.exports = config => {
  config = withGradleProperties(config, mod => {
    mod.modResults = enableR8FullMode(mod.modResults)
    return mod
  })
  config = withAndroidManifest(config, mod => {
    mod.modResults = trimManifestProviders(mod.modResults)
    return mod
  })
  config = withProjectBuildGradle(config, mod => {
    mod.modResults.contents = patchProjectBuildGradle(mod.modResults.contents)
    return mod
  })
  config = withAppBuildGradle(config, mod => {
    mod.modResults.contents = patchAppBuildGradle(mod.modResults.contents)
    return mod
  })
  config = withMainApplication(config, mod => {
    mod.modResults.contents = patchMainApplication(mod.modResults.contents)
    return mod
  })
  return withDangerousMod(config, ['android', mod => {
    const file = path.join(mod.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro')
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    fs.writeFileSync(file, appendProguardRules(current))
    return mod
  }])
}

module.exports.trimManifestProviders = trimManifestProviders
module.exports.patchAppBuildGradle = patchAppBuildGradle
module.exports.patchProjectBuildGradle = patchProjectBuildGradle
module.exports.patchMainApplication = patchMainApplication
module.exports.enableR8FullMode = enableR8FullMode
module.exports.appendProguardRules = appendProguardRules
