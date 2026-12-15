Pod::Spec.new do |s|
  s.name = 'NessieKelpie'
  s.version = '0.1.0'
  s.summary = 'Nessie Expo entry point for its complete native Kelpie browser.'
  s.homepage = 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie'
  s.license = { :type => 'MIT' }
  s.author = 'UnlikeOtherAI'
  s.source = { :git => 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie.git' }
  s.platforms = { :ios => '16.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.dependency 'ExpoModulesCore'
  s.dependency 'NessieKelpieHost', '0.1.0'
end
