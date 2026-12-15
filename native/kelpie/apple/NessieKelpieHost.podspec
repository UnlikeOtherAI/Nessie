Pod::Spec.new do |s|
  s.name = 'NessieKelpieHost'
  s.version = '0.1.0'
  s.summary = 'Nessie window ownership and its current UOA session for Kelpie.'
  s.homepage = 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie'
  s.license = { :type => 'MIT' }
  s.author = 'UnlikeOtherAI'
  s.source = { :git => 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie.git' }
  s.platforms = { :ios => '16.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = ['NessieKelpie{Controller,Grant,Session,Transport,IOSHost,IOSPresentation}.swift']
  s.dependency 'KelpieBrowser', '0.2.0'
  s.frameworks = ['UIKit', 'SwiftUI', 'WebKit']
end
