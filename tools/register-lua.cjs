// Lets Node import .lua files as strings, matching the backend's webpack config.
const { readFileSync } = require('node:fs');

require.extensions['.lua'] = (module, filename) => {
  module.exports = readFileSync(filename, 'utf8');
};
