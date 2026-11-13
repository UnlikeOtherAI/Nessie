#import "NDStorage.h"
#include "nessie_dictation_dispatch.h"
@implementation NDStorage { nd_core *_core; }
- (instancetype)initWithPath:(NSString *)path readOnly:(BOOL)readOnly {
    self = [super init];
    if (self) { _core = nd_open(path.UTF8String, readOnly); if (!_core) return nil; }
    return self;
}
- (void)dealloc { nd_close(_core); }
- (NSString *)request:(NSString *)action value:(NSString *)value session:(NSString *)session {
    char *text = nd_request(_core, action.UTF8String, value.UTF8String, session.UTF8String);
    if (!text) return nil;
    NSString *result = [NSString stringWithUTF8String:text]; nd_free(text); return result;
}
@end
