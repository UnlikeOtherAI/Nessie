Pod::Spec.new do |s|
  s.name = 'NessieLiveProgress'
  s.version = '0.1.0'
  s.summary = 'Live progress of an agent’s work: starts, updates and ends of the Live Activity.'
  s.homepage = 'https://github.com/UnlikeOtherAI/Nessie'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.source = { :git => 'https://github.com/UnlikeOtherAI/Nessie.git' }
  s.platforms = { :ios => '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.frameworks = 'ActivityKit'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
end
