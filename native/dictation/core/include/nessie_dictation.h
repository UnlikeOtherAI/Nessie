#pragma once
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
/* Each handle serializes its connection. Separate processes use SQLite WAL.
 * All returned strings belong to the caller and must use nd_free. No audio is stored.
 * Errors are stable codes, never exception text or transcript contents. */
/* One dictation runs until the person stops it, up to an hour. Platforms cut it
 * into segments of at most ND_SEGMENT_SECONDS for the engine and admit one
 * core session for the whole dictation when it stops. */
#define ND_DICTATION_SECONDS 3600
#define ND_SEGMENT_SECONDS 55
#define ND_TRANSCRIPT_BYTES 262144
typedef struct nd_core nd_core;
typedef uint64_t nd_session;
nd_core *nd_open(const char *database_path, int read_only);
void nd_close(nd_core *core);
void nd_free(char *value);
char *nd_copy_text(const char *value);
/* Owned snapshot of the last error. Serialize operation + error reads when
 * attributing it to a particular call. Closing requires all callers to finish. */
char *nd_error(nd_core *core);
char *nd_settings(nd_core *core);
int nd_set_enabled(nd_core *core, int enabled);
int nd_set_history(nd_core *core, int enabled);
int nd_set_shortcut(nd_core *core, const char *shortcut);
char *nd_history(nd_core *core);
/* JSON operations on the shared Notes and Dictionary store. Payload is bounded
 * and validated; arbitrary SQL is never accepted. */
char *nd_library(nd_core *core, const char *action, const char *payload);
char *nd_sync(nd_core *core, const char *action, const char *payload);
char *nd_dictionary_apply(nd_core *core, const char *text);
int nd_clear_history(nd_core *core);
/* Native loaders call ready only after verifying every pinned model file and
 * successfully constructing the CPU engine. The core owns recognition admission. */
int nd_model_ready(nd_core *core, int ready);
/* Zero means admission failed. Tokens belong to this handle, never repeat, and
 * must accompany completion/cancellation, including asynchronous cleanup.
 * Disable and model-unready invalidate the current token permanently. */
nd_session nd_begin(nd_core *core, size_t samples, int sample_rate);
char *nd_complete_transcript(nd_core *core, nd_session session, const char *transcript);
int nd_complete(nd_core *core, nd_session session, const char *transcript);
int nd_cancel(nd_core *core, nd_session session);
/* Synchronous model adapter: core admits/validates the audio, calls the engine,
 * persists the result and releases the slot on every outcome. */
typedef int (*nd_recognize)(void *context, nd_session session, const int16_t *pcm, size_t samples, char **text);
char *nd_transcribe(nd_core *core, const int16_t *pcm, size_t samples,
                    nd_recognize recognize, void *context);
#ifdef __cplusplus
}
#endif
