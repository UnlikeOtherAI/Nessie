#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
@interface NDStorage : NSObject
- (nullable instancetype)initWithPath:(NSString *)path readOnly:(BOOL)readOnly;
- (nullable NSString *)request:(NSString *)action value:(NSString *)value;
@end
NS_ASSUME_NONNULL_END
