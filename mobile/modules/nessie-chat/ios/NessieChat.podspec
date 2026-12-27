require 'json'
a2ui = JSON.parse(File.read(File.join(__dir__, '../a2ui-package.json')))

Pod::Spec.new do |s|
  s.name = 'NessieChat'
  s.version = '0.1.0'
  s.summary = 'Native iOS conversation controls for Nessie.'
  s.homepage = 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'UnlikeOtherAI'
  s.source = { :git => 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie.git' }
  s.platforms = { :ios => '17.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  # Clients keeps one catalogue per section beside its screens (Clients/**/Clients*.xcstrings).
  s.resource_bundles = { "NessieChatStrings" => ["*.xcstrings", "release-notes.generated.json", "ClientsRenderer.generated.js", "DrawingRenderer.generated.js", "Clients/**/*.xcstrings", "RequiredApps/*.xcstrings", "FamilyArt/*.webp", "BrowserArt/*.png", "PortraitStyles/*.webp", "Emoji.json", "Emoji-LICENSE.txt"] }
  # A2UI v0.12.0+swift, including its v1.0 Basic catalogue renderer.
  spm_dependency(s, url: a2ui.fetch('url'),
    requirement: { kind: 'revision', revision: a2ui.fetch('plugin').fetch('fingerprint') },
    products: ['A2UISwiftCore', 'A2UISwiftUI', 'BasicCatalogSwiftUI'])
  s.dependency 'ExpoModulesCore'
  s.dependency 'NessieSession'
  s.dependency 'NessieVoiceCall'
  s.dependency 'NessieUI'
  s.dependency 'NessieFamilyUI'
end
