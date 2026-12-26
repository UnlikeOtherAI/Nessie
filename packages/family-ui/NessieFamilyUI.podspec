# Local pod for the same library target as Package.swift.
Pod::Spec.new do |s|
  s.name = 'NessieFamilyUI'
  s.version = '0.0.0'
  s.summary = 'SwiftUI components for Nessie Family.'
  s.homepage = 'https://nessie.works'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.source = { :git => 'https://github.com/UnlikeOtherAI/Nessie.git' }
  s.platforms = { :ios => '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = 'ios/Sources/NessieFamilyUI/**/*.swift'
  s.dependency 'NessieUI'
end
