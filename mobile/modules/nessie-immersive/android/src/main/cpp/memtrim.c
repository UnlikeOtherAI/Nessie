#include <dlfcn.h>
#include <jni.h>

/* Android Bionic Scudo/jemalloc mallopt constants (bionic/libc/include/malloc.h). */
#define NESSIE_M_DECAY_TIME (-100)
#define NESSIE_M_PURGE      (-101)
#define NESSIE_M_PURGE_ALL  (-105)

typedef int (*mallopt_fn)(int, int);

static mallopt_fn resolve_mallopt(void) {
  static int resolved = 0;
  static mallopt_fn fn = 0;
  if (!resolved) {
    fn = (mallopt_fn)dlsym(RTLD_DEFAULT, "mallopt");
    resolved = 1;
  }
  return fn;
}

JNIEXPORT jboolean JNICALL
Java_expo_modules_nessieimmersive_NessieMemoryTrim_nativeConfigureScudo(
    JNIEnv *env, jclass clazz) {
  (void)env;
  (void)clazz;
  mallopt_fn fn = resolve_mallopt();
  if (!fn) return JNI_FALSE;
  /* Ask Scudo to release unused dirty pages back to the kernel after 1 second. */
  return fn(NESSIE_M_DECAY_TIME, 1) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jboolean JNICALL
Java_expo_modules_nessieimmersive_NessieMemoryTrim_nativePurgeHeap(
    JNIEnv *env, jclass clazz) {
  (void)env;
  (void)clazz;
  mallopt_fn fn = resolve_mallopt();
  if (!fn) return JNI_FALSE;
  /* Prefer M_PURGE_ALL (Android 14+ Scudo full cache purge), falling back to M_PURGE. */
  if (fn(NESSIE_M_PURGE_ALL, 0)) return JNI_TRUE;
  return fn(NESSIE_M_PURGE, 0) ? JNI_TRUE : JNI_FALSE;
}
