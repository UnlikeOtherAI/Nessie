#include <dlfcn.h>
#include <jni.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>

/* Android Bionic Scudo/jemalloc mallopt constants (bionic/libc/include/malloc.h). */
#define NESSIE_M_DECAY_TIME (-100)
#define NESSIE_M_PURGE      (-101)
#define NESSIE_M_PURGE_ALL  (-105)
/* Linux 5.4+ non-destructive page reclaim (include/uapi/asm-generic/mman-common.h). */
#define NESSIE_MADV_PAGEOUT 21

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

static int ends_with(const char *str, const char *suffix) {
  size_t str_len = strlen(str);
  size_t suf_len = strlen(suffix);
  return str_len >= suf_len && strcmp(str + str_len - suf_len, suffix) == 0;
}

static int classify_vma(const char *perms, const char *path) {
  if (strncmp(path, "/data/app/", 10) != 0) return 0;
  if (ends_with(path, "/libnessie_memtrim.so")) return 0;
  /* Strictly non-writable clean app code/asset mappings -> MADV_DONTNEED. */
  if (perms[0] == 'r' && perms[1] == '-' &&
      (perms[2] == '-' || perms[2] == 'x') &&
      (perms[3] == 'p' || perms[3] == 's')) {
    if (ends_with(path, ".apk") || ends_with(path, ".odex") ||
        ends_with(path, ".vdex") || ends_with(path, ".so")) {
      return 1;
    }
  }
  /* ART maps immutable base.vdex as rw-p on Android 12+; MADV_PAGEOUT is kernel-safe
     and non-destructive even on rw-p mappings (never discards dirty bytes). */
  if (perms[0] == 'r' && perms[1] == 'w' && perms[2] == '-' && perms[3] == 'p' &&
      ends_with(path, ".vdex")) {
    return 2;
  }
  return 0;
}

static jlong advise_vma(
    int kind,
    unsigned long start,
    unsigned long end,
    unsigned long rss_kb,
    unsigned long dirty_kb,
    unsigned long anon_kb,
    uintptr_t page_mask) {
  /* Never advise any VMA with dirty or anonymous pages (protects ELF RELRO r--p segments). */
  if (kind == 0 || rss_kb == 0 || dirty_kb != 0 || anon_kb != 0) return 0;
  uintptr_t aligned_start = ((uintptr_t)start + page_mask) & ~page_mask;
  uintptr_t aligned_end = (uintptr_t)end & ~page_mask;
  if (aligned_end <= aligned_start) return 0;
  size_t len = (size_t)(aligned_end - aligned_start);
  int advice = (kind == 2) ? NESSIE_MADV_PAGEOUT : MADV_DONTNEED;
  return madvise((void *)aligned_start, len, advice) == 0 ? (jlong)len : 0;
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

/*
 * Walks /proc/self/smaps and releases cold clean pages from file-backed app
 * mappings (.apk, .odex, .vdex, .so) that ART eagerly prefetches via MADV_WILLNEED.
 * Checks Private_Dirty == 0 && Shared_Dirty == 0 && Anonymous == 0 per VMA so
 * ELF RELRO (r--p with dirty relocated pointers) is never touched.
 */
JNIEXPORT jlong JNICALL
Java_expo_modules_nessieimmersive_NessieMemoryTrim_nativeTrimReadOnlyMappings(
    JNIEnv *env, jclass clazz) {
  (void)env;
  (void)clazz;
  FILE *smaps = fopen("/proc/self/smaps", "r");
  if (!smaps) return 0;

  long page_size = sysconf(_SC_PAGESIZE);
  if (page_size <= 0) page_size = 4096;
  uintptr_t page_mask = (uintptr_t)(page_size - 1);

  jlong advised_bytes = 0;
  int kind = 0;
  unsigned long cur_start = 0;
  unsigned long cur_end = 0;
  unsigned long rss_kb = 0;
  unsigned long dirty_kb = 0;
  unsigned long anon_kb = 0;

  char line[1024];
  while (fgets(line, sizeof(line), smaps)) {
    size_t len = strlen(line);
    if (len > 0 && line[len - 1] != '\n') {
      int ch;
      while ((ch = fgetc(smaps)) != EOF && ch != '\n') {}
    }

    unsigned long start = 0;
    unsigned long end = 0;
    char perms[8] = {0};
    char path[512] = {0};
    int matched = sscanf(line, "%lx-%lx %7s %*x %*x:%*x %*u %511[^\n]",
                         &start, &end, perms, path);
    if (matched >= 3) {
      advised_bytes += advise_vma(kind, cur_start, cur_end, rss_kb, dirty_kb, anon_kb, page_mask);
      cur_start = start;
      cur_end = end;
      rss_kb = 0;
      dirty_kb = 0;
      anon_kb = 0;
      kind = (matched == 4) ? classify_vma(perms, path) : 0;
      continue;
    }

    if (kind == 0) continue;
    unsigned long kb = 0;
    if (sscanf(line, "Rss: %lu kB", &kb) == 1) {
      rss_kb = kb;
    } else if (sscanf(line, "Private_Dirty: %lu kB", &kb) == 1 ||
               sscanf(line, "Shared_Dirty: %lu kB", &kb) == 1 ||
               sscanf(line, "Swap: %lu kB", &kb) == 1) {
      dirty_kb += kb;
    } else if (sscanf(line, "Anonymous: %lu kB", &kb) == 1) {
      anon_kb += kb;
    }
  }
  advised_bytes += advise_vma(kind, cur_start, cur_end, rss_kb, dirty_kb, anon_kb, page_mask);
  fclose(smaps);
  return advised_bytes;
}
