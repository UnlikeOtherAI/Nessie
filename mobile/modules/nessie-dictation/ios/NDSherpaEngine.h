#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Thin Objective-C++ wrapper around sherpa-onnx's OfflineRecognizer for the pinned
/// Parakeet TDT `nemo_transducer` int8 model. Holds zero memory until `loadModelAtDirectory:error:`
/// is called and frees ONNX weights immediately on `releaseEngine`.
@interface NDSherpaEngine : NSObject

@property (class, readonly) BOOL isCompiledIn;
@property (readonly) BOOL isLoaded;

- (BOOL)loadModelAtDirectory:(NSString *)directory error:(NSError * _Nullable * _Nullable)error;
- (nullable NSString *)transcribePCM16:(NSData *)pcm16Data
                            sampleRate:(NSInteger)sampleRate
                                 error:(NSError * _Nullable * _Nullable)error;
- (void)releaseEngine;

@end

NS_ASSUME_NONNULL_END
