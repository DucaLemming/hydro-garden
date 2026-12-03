// Gives every script and the stylesheet a version from its content, so a browser never mixes a new file
// with an old cached one after an update. Run before each commit: node tools/stamp.mjs  (--check only verifies).
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = new URL('..', import.meta.url).pathname;
const v = f => createHash('sha256').update(readFileSync(root + f)).digest('hex').slice(0, 10);
const mods = readdirSync(root + 'js').filter(f => f.endsWith('.js')).sort().map(f => `js/${f}`);
const map = JSON.stringify({ imports: Object.fromEntries(mods.map(f => [`./${f}`, `./${f}?v=${v(f)}`])) });
const block = `<!-- stamp -->
<link rel="stylesheet" href="css/style.css?v=${v('css/style.css')}">
<script type="importmap">${map}</script>
<!-- /stamp -->`;
const tail = `<!-- boot -->
<script src="js/vendor/qrcode.js?v=${v('js/vendor/qrcode.js')}"></script>
<script type="module" src="js/app.js?v=${v('js/app.js')}"></script>
<script>
// If the page has not started after a few seconds (usually a half-finished update in the browser cache), offer a fresh load.
setTimeout(function () { if (window.hydroBooted) return; var a = document.getElementById('app'); a.innerHTML = '<div class="card" style="margin:1rem"><h2>The site was just updated</h2><p>Your browser still holds part of the old version.</p><p><a class="btn primary" href="' + location.pathname + '?r=' + Date.now() + location.hash + '">Load the new version</a></p></div>'; }, 6000);
</script>
<!-- /boot -->`;
const html = readFileSync(root + 'index.html', 'utf8');
const out = html.replace(/<!-- stamp -->[\s\S]*?<!-- \/stamp -->/, block).replace(/<!-- boot -->[\s\S]*?<!-- \/boot -->/, tail);
if (process.argv.includes('--check')) { if (out !== html) { console.error('index.html is not stamped: run node tools/stamp.mjs'); process.exit(1); } console.log('STAMP OK'); }
else { writeFileSync(root + 'index.html', out); console.log('stamped', mods.length, 'modules'); }
