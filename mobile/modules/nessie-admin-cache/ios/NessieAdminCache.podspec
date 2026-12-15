Pod::Spec.new do |s|
  s.name = 'NessieAdminCache'
  s.version = '1.0.0'
  s.summary = 'Accepted Nessie admin documents'
  s.description = s.summary
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.homepage = 'https://nessie.works'
  s.source = { :git => 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.resource_bundles = { 'NessieAdminDocument' => ['generated/*.{json,gz}'] }
end
