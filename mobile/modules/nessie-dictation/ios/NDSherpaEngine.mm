#import "NDSherpaEngine.h"

#include <cstdint>
#include <cstring>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#if __has_include(<sherpa-onnx/c-api/cxx-api.h>)
#include <sherpa-onnx/c-api/cxx-api.h>
#define NESSIE_HAS_SHERPA_ONNX 1
#elif __has_include(<sherpa_onnx/sherpa-onnx/c-api/cxx-api.h>)
#include <sherpa_onnx/sherpa-onnx/c-api/cxx-api.h>
#define NESSIE_HAS_SHERPA_ONNX 1
#else
#define NESSIE_HAS_SHERPA_ONNX 0
#endif

static NSString *const NDSherpaErrorDomain = @"dictation.sherpa";

@implementation NDSherpaEngine {
  std::mutex _mutex;
#if NESSIE_HAS_SHERPA_ONNX
  std::optional<sherpa_onnx::cxx::OfflineRecognizer> _recognizer;
  std::string _loadedDirectory;
#endif
}

+ (BOOL)isCompiledIn {
#if NESSIE_HAS_SHERPA_ONNX
  return YES;
#else
  return NO;
#endif
}

- (BOOL)isLoaded {
  std::lock_guard<std::mutex> lock(_mutex);
#if NESSIE_HAS_SHERPA_ONNX
  return _recognizer.has_value();
#else
  return NO;
#endif
}

- (void)dealloc {
  [self releaseEngine];
}

- (BOOL)loadModelAtDirectory:(NSString *)directory error:(NSError **)error {
  std::lock_guard<std::mutex> lock(_mutex);
#if NESSIE_HAS_SHERPA_ONNX
  if (directory.length == 0) {
    if (error) {
      *error = [NSError errorWithDomain:NDSherpaErrorDomain code:1 userInfo:@{
        NSLocalizedDescriptionKey: @"Model directory is empty"
      }];
    }
    return NO;
  }
  const std::string dir(directory.fileSystemRepresentation);
  if (_recognizer.has_value() && _loadedDirectory == dir) {
    return YES;
  }
  _recognizer.reset();
  _loadedDirectory.clear();
  try {
    sherpa_onnx::cxx::OfflineRecognizerConfig config;
    config.feat_config.sample_rate = 16000;
    config.feat_config.feature_dim = 80;
    config.model_config.transducer.encoder = dir + "/encoder.int8.onnx";
    config.model_config.transducer.decoder = dir + "/decoder.int8.onnx";
    config.model_config.transducer.joiner = dir + "/joiner.int8.onnx";
    config.model_config.tokens = dir + "/tokens.txt";
    config.model_config.model_type = "nemo_transducer";
    config.model_config.num_threads = 2;
    config.model_config.provider = "cpu";
    config.model_config.debug = false;
    config.decoding_method = "greedy_search";
    _recognizer = sherpa_onnx::cxx::OfflineRecognizer::Create(config);
    _loadedDirectory = dir;
    return YES;
  } catch (const std::exception &ex) {
    if (error) {
      *error = [NSError errorWithDomain:NDSherpaErrorDomain code:2 userInfo:@{
        NSLocalizedDescriptionKey: [NSString stringWithUTF8String:ex.what()] ?: @"Failed to load model"
      }];
    }
    return NO;
  } catch (...) {
    if (error) {
      *error = [NSError errorWithDomain:NDSherpaErrorDomain code:3 userInfo:@{
        NSLocalizedDescriptionKey: @"Unknown error loading speech model"
      }];
    }
    return NO;
  }
#else
  (void)directory;
  if (error) {
    *error = [NSError errorWithDomain:NDSherpaErrorDomain code:99 userInfo:@{
      NSLocalizedDescriptionKey: @"sherpa-onnx framework not linked"
    }];
  }
  return NO;
#endif
}

- (nullable NSString *)transcribePCM16:(NSData *)pcm16Data
                            sampleRate:(NSInteger)sampleRate
                                 error:(NSError **)error {
  std::lock_guard<std::mutex> lock(_mutex);
#if NESSIE_HAS_SHERPA_ONNX
  if (!_recognizer.has_value()) {
    if (error) {
      *error = [NSError errorWithDomain:NDSherpaErrorDomain code:4 userInfo:@{
        NSLocalizedDescriptionKey: @"Speech recognizer is not loaded"
      }];
    }
    return nil;
  }
  const NSUInteger byteCount = pcm16Data.length;
  if (byteCount < 2) {
    return @"";
  }
  const size_t sampleCount = byteCount / sizeof(int16_t);
  std::vector<float> samples(sampleCount);
  const auto *bytes = static_cast<const uint8_t *>(pcm16Data.bytes);
  for (size_t i = 0; i < sampleCount; ++i) {
    const int16_t sample = static_cast<int16_t>(
      static_cast<uint16_t>(bytes[i * 2]) | (static_cast<uint16_t>(bytes[i * 2 + 1]) << 8));
    samples[i] = static_cast<float>(sample) / 32768.0f;
  }
  try {
    auto stream = _recognizer->CreateStream();
    stream.AcceptWaveform(static_cast<int32_t>(sampleRate), samples.data(), static_cast<int32_t>(sampleCount));
    _recognizer->Decode(&stream);
    const auto result = _recognizer->GetResult(&stream);
    return [NSString stringWithUTF8String:result.text.c_str()] ?: @"";
  } catch (const std::exception &ex) {
    if (error) {
      *error = [NSError errorWithDomain:NDSherpaErrorDomain code:5 userInfo:@{
        NSLocalizedDescriptionKey: [NSString stringWithUTF8String:ex.what()] ?: @"Transcription failed"
      }];
    }
    return nil;
  } catch (...) {
    if (error) {
      *error = [NSError errorWithDomain:NDSherpaErrorDomain code:6 userInfo:@{
        NSLocalizedDescriptionKey: @"Unknown error transcribing audio"
      }];
    }
    return nil;
  }
#else
  (void)pcm16Data;
  (void)sampleRate;
  if (error) {
    *error = [NSError errorWithDomain:NDSherpaErrorDomain code:99 userInfo:@{
      NSLocalizedDescriptionKey: @"sherpa-onnx framework not linked"
    }];
  }
  return nil;
#endif
}

- (void)releaseEngine {
  std::lock_guard<std::mutex> lock(_mutex);
#if NESSIE_HAS_SHERPA_ONNX
  _recognizer.reset();
  _loadedDirectory.clear();
#endif
}

@end
