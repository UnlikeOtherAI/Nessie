Pod::Spec.new do |s|
  s.name = 'NessieDictationCore'
  s.version = '1.0.0'
  s.summary = 'Shared local dictation core and microphone adapter'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.homepage = 'https://nessie.works'
  s.source = { :git => 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'React-jsi'
  s.source_files = '*.{swift,h,mm,cpp}'
  s.public_header_files = 'NDStorage.h', 'NDHermesMemory.h', 'NDSherpaEngine.h'
  s.libraries = 'sqlite3', 'c++'
  s.pod_target_xcconfig = { 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'HEADER_SEARCH_PATHS' => '$(PODS_TARGET_SRCROOT)/../../../../native/dictation/core/include' }
end
