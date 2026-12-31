'use strict';

// Rebuild the self-contained GitHub Pages edition from the browser entry point.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const icon = 'data:image/svg+xml;base64,' + Buffer.from(read('radio.svg')).toString('base64');
const notices = ['vendor/d3.LICENSE', 'vendor/topojson-client.LICENSE', 'data/SOURCE.md']
  .map(file => file + '\n' + read(file)).join('\n');
const scripts = [];
const page = read('index.html')
  .replaceAll('"radio.svg"', '"' + icon + '"')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, file) =>
    '<style>\n' + read(file) + '\n</style>')
  .replace(/\s*<script defer src="([^"]+)"><\/script>/g, (_, file) => {
    // Inline scripts run immediately. Place them after the UI, in source order.
    const source = read(file);
    if (/<\/script/i.test(source)) throw new Error('Inline script contains an end tag: ' + file);
    scripts.push('<script>\n' + source + '\n</script>');
    return '';
  })
  .replace('</body>', () => '<!--\n' + notices + '\n-->\n' + scripts.join('\n') + '\n</body>');
const output = path.join(root, 'docs');
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'index.html'), page);
console.log('docs/index.html (' + Buffer.byteLength(page) + ' bytes)');
