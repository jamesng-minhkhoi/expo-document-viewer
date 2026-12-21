const { defineConfig } = require('eslint/config');
const universeConfig = require('eslint-config-universe/flat/native');

module.exports = defineConfig([
  ...universeConfig,
  {
    ignores: ['build/**', 'example/**', 'node_modules/**', 'scripts/**', 'evidence/**'],
  },
]);
