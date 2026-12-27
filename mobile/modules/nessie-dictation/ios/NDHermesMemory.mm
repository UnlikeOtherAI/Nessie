#import "NDHermesMemory.h"
#include <jsi/instrumentation.h>
#include <jsi/jsi.h>
#include <malloc/malloc.h>

@interface NSObject (NessieEXJavaScriptRuntimeBridge)
- (facebook::jsi::Runtime *)get;
@end

@implementation NDHermesMemory

+ (void)collectGarbageOnRuntime:(nullable id)runtime reason:(NSString *)reason {
  if (!runtime || ![runtime respondsToSelector:@selector(get)]) {
    return;
  }
  facebook::jsi::Runtime *rt = [runtime get];
  if (rt == nullptr) {
    return;
  }
  std::string cause(reason.UTF8String ?: "background");
  rt->instrumentation().collectGarbage(cause);
  malloc_zone_pressure_relief(NULL, 0);
}

@end
