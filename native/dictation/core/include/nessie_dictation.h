#pragma once
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
/* Each handle serializes its connection. Separate processes use SQLite WAL.
 * All returned strings belong to the caller and must use nd_free. No audio is stored.
 * Errors are stable codes, never exception text or transcript contents. */
typedef struct nd_core nd_core;
nd_core *nd_open(const char *database_path, int read_only);
void nd_close(nd_core *core);
void nd_free(char *value);
char *nd_copy_text(const char *value);
const char *nd_error(nd_core *core);
char *nd_settings(nd_core *core);
int nd_set_enabled(nd_core *core, int enabled);
int nd_set_history(nd_core *core, int enabled);
int nd_set_shortcut(nd_core *core, const char *shortcut);
char *nd_history(nd_core *core);
int nd_clear_history(nd_core *core);
/* Native loaders call ready only after verifying every pinned model file and
 * successfully constructing the CPU engine. The core owns recognition admission. */
int nd_model_ready(nd_core *core, int ready);
int nd_begin(nd_core *core, size_t samples, int sample_rate);
int nd_complete(nd_core *core, const char *transcript);
int nd_cancel(nd_core *core);
/* Synchronous model adapter: core admits/validates the audio, calls the engine,
 * persists the result and releases the slot on every outcome. */
typedef int (*nd_recognize)(void *context, const int16_t *pcm, size_t samples, char **text);
char *nd_transcribe(nd_core *core, const int16_t *pcm, size_t samples,
                    nd_recognize recognize, void *context);
#ifdef __cplusplus
}
#endif
