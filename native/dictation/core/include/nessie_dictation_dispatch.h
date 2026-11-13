#pragma once
#include "nessie_dictation.h"
#ifdef __cplusplus
extern "C" {
#endif
/* Narrow native-only bridge. Values are literal arguments, never SQL or paths. */
char *nd_request(nd_core *core, const char *action, const char *value);
#ifdef __cplusplus
}
#endif
