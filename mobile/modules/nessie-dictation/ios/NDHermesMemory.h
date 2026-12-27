#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Triggers a full Hermes garbage collection and releases empty allocator pages
/// when called on the JavaScript runtime thread.
@interface NDHermesMemory : NSObject
+ (void)collectGarbageOnRuntime:(nullable id)runtime reason:(NSString *)reason;
@end

NS_ASSUME_NONNULL_END
