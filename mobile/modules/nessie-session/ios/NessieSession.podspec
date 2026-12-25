Pod::Spec.new do |s|
  s.name = 'NessieSession'
  s.version = '0.1.0'
  s.summary = 'The signed-in session of the Nessie app: refresh credential, renewal, accounts and teams.'
  s.homepage = 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.source = { :git => 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie.git' }
  s.platforms = { :ios => '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.frameworks = 'Security'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
end
