#!/usr/bin/env node
// Launcher for the companion host. The real code is compiled into dist/ (npm run compile).
const path = require('path');
const fs = require('fs');
const cli = path.join(__dirname, '..', 'dist', 'companion', 'cli.js');
if (!fs.existsSync(cli)) {
  process.stderr.write('md-editor-plus-zed: build it first with `npm install && npm run compile`.\n');
  process.exit(1);
}
require(cli);
