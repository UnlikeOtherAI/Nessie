# Local pod for the same library target as Package.swift. The gallery is a separate target.
Pod::Spec.new do |s|
  s.name = 'NessieUI'
  s.version = '0.0.0'
  s.summary = 'Shared SwiftUI components for Nessie.'
  s.homepage = 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.source = { :git => 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie.git' }
  s.platforms = { :ios => '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = 'ios/Sources/NessieUI/**/*.swift'
end
