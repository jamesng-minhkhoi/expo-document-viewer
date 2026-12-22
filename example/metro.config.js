const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

config.watchFolders = [path.resolve(__dirname, '..')];
config.resolver.assetExts.push('pdf', 'heic', 'txt', 'csv', 'rtf', 'docx', 'xlsx', 'doc', 'pptx', 'bin');

module.exports = config;
