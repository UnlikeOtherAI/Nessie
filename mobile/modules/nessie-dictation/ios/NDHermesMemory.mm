#import "NDHermesMemory.h"
#include <malloc/malloc.h>
#if __has_include(<jsi/jsi.h>) && __has_include(<jsi/instrumentation.h>)
#include <jsi/instrumentation.h>
#include <jsi/jsi.h>
#define NESSIE_HAS_JSI 1
#else
#define NESSIE_HAS_JSI 0
#endif

#if NESSIE_HAS_JSI
@interface NSObject (NessieEXJavaScriptRuntimeBridge)
- (facebook::jsi::Runtime *)get;
@end
#endif

@implementation NDHermesMemory

+ (void)collectGarbageOnRuntime:(nullable id)runtime reason:(NSString *)reason {
#if NESSIE_HAS_JSI
  if (!runtime || ![runtime respondsToSelector:@selector(get)]) {
    return;
  }
  facebook::jsi::Runtime *rt = [runtime get];
  if (rt == nullptr) {
    return;
  }
  std::string cause(reason.UTF8String ?: "background");
  rt->instrumentation().collectGarbage(cause);
#else
  (void)runtime;
  (void)reason;
#endif
  malloc_zone_pressure_relief(NULL, 0);
}

@end
