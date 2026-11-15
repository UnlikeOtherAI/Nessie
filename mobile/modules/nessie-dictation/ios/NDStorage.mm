#import "NDStorage.h"
#include "nessie_dictation_dispatch.h"
#ifndef NESSIE_DICTATION_KEYBOARD
#include "../../../../native/dictation/apple/history_sync.h"
#endif
@implementation NDStorage { nd_core *_core; void *_cloud; }
- (instancetype)initWithPath:(NSString *)path readOnly:(BOOL)readOnly {
    self = [super init];
    if (self) { _core = nd_open(path.UTF8String, readOnly); if (!_core) return nil;
        #ifndef NESSIE_DICTATION_KEYBOARD
        if (!readOnly) _cloud = nd_cloud_start(path.UTF8String);
#endif
    }
    return self;
}
- (void)dealloc {
#ifndef NESSIE_DICTATION_KEYBOARD
    nd_cloud_stop(_cloud);
#endif
    nd_close(_core);
}
- (NSString *)request:(NSString *)action value:(NSString *)value session:(NSString *)session {
#ifndef NESSIE_DICTATION_KEYBOARD
    if ([action isEqualToString:@"historySync"]) {
        char *status = nd_cloud_status(_cloud);
        NSString *value = status ? [NSString stringWithUTF8String:status] : @"icloud_unavailable";
        nd_free(status);
        NSData *json = [NSJSONSerialization dataWithJSONObject:@{ @"status": value } options:0 error:nil];
        return [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    }
#endif
    char *text = nd_request(_core, action.UTF8String, value.UTF8String, session.UTF8String);
    if (!text) return nil;
    NSString *result = [NSString stringWithUTF8String:text]; nd_free(text); return result;
}
@end
