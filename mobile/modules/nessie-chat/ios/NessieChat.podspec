Pod::Spec.new do |s|
  s.name = 'NessieChat'
  s.version = '0.1.0'
  s.summary = 'Native iOS conversation controls for Nessie.'
  s.homepage = 'https://github.com/UnlikeOtherAI/Nessie'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.source = { :git => 'https://github.com/UnlikeOtherAI/Nessie.git' }
  s.platforms = { :ios => '16.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.resource_bundles = { "NessieChatStrings" => ["NativeChat.xcstrings", "Emoji.json", "Emoji-LICENSE.txt"] }
  s.dependency 'ExpoModulesCore'
end
