#pragma once
#ifdef __cplusplus
extern "C" {
#endif
/* Start on any thread. The adapter owns a separate SQLite connection. */
void *nd_cloud_start(const char *database_path);
void nd_cloud_stop(void *handle);
char *nd_cloud_status(void *handle); /* nd_free */
#ifdef __cplusplus
}
#endif
