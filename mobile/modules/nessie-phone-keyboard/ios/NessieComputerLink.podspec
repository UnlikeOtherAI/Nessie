Pod::Spec.new do |s|
  s.name = 'NessieComputerLink'
  s.version = '1.0.0'
  s.summary = 'iPhone computer keyboard over the local network: Bonjour discovery and pinned HTTPS'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.homepage = 'https://nessie.works'
  s.source = { :git => 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
end
