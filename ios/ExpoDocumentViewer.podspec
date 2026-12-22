require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'ExpoDocumentViewer'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = 'Native PDF and document viewer Expo module backed by PDFKit on iOS and androidx.pdf on Android.'
  s.license        = package['license']
  s.author         = 'expo-document-viewer contributors'
  s.homepage       = package['homepage'] || 'https://github.com/jamesng-minhkhoi/expo-document-viewer'
  s.platforms      = {
    :ios => '16.4'
  }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/jamesng-minhkhoi/expo-document-viewer.git', tag: "v#{s.version}" }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'PDFKit', 'UIKit', 'CoreGraphics', 'QuartzCore', 'ImageIO', 'WebKit'
  s.libraries = 'compression'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
