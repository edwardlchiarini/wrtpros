// Optional static Netlify build. Existing Node and GitHub Pages source remains unchanged.
// Run: node scripts/build-netlify-static.js [--check]
// No deploy or network calls are performed.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'public');
const dest = path.join(root, 'dist-netlify');

// Never publish legacy PHP, the retired homepage interceptor or old hosting metadata.
const excludedRootFiles = new Set(['contact.php', 'README.txt', 'CNAME', 'script.js']);
function shouldCopy(sourcePath) {
  const relative = path.relative(src, sourcePath);
  if (!relative) return true;
  return !excludedRootFiles.has(relative) && !/\.php$/i.test(relative);
}
function verifyCopyPolicy() {
  for (const file of excludedRootFiles) {
    if (shouldCopy(path.join(src, file))) throw new Error('Unexpected allowed legacy file: ' + file);
  }
  for (const file of ['index.html', 'assets/css/style.css', 'assets/images/logo.svg', 'assets/js/site.js', 'pages/gallery.html', 'handlehunt/index.html', 'handlehunt/app.js']) {
    if (!shouldCopy(path.join(src, file)) || !fs.existsSync(path.join(src, file))) {
      throw new Error('Missing required static source: ' + file);
    }
  }
  if (shouldCopy(path.join(src, 'nested', 'example.PHP'))) throw new Error('PHP exclusion failed');
}
verifyCopyPolicy();

function transform(html) {
  function replaceOne(input, before, after) {
    if (input.split(before).length !== 2) throw new Error("Unexpected source markup: " + before);
    return input.replace(before, after);
  }
  let out=replaceOne(html,'<form id="contact-form" class="form" method="POST" action="/api/contact">','<form id="contact-form" class="form" name="wrtpros-service-request" method="POST" action="/contact-received.html" data-netlify="true" netlify-honeypot="bot-field">\n        <input type="hidden" name="form-name" value="wrtpros-service-request">\n        <div hidden><label>Leave this field blank <input name="bot-field" tabindex="-1" autocomplete="off"></label></div>');
  out=replaceOne(out,'<option>Design-Build Fabrication</option>','<option>Design-Build Fabrication</option>\n            <option>Holiday Light Installation</option>');
  // Accept the current safer source and the legacy source during transition; reject ambiguous or missing markup.
  const oldPlaceholder = 'Address, what happened, when it occurred, and any claim info if available.';
  const safePlaceholder = 'City or ZIP, what happened, and when. Please do not enter policy numbers or sensitive information.';
  const oldCount = out.split(oldPlaceholder).length - 1;
  const safeCount = out.split(safePlaceholder).length - 1;
  if (oldCount === 1 && safeCount === 0) out = replaceOne(out, oldPlaceholder, safePlaceholder);
  else if (oldCount !== 0 || safeCount !== 1) throw new Error('Unexpected contact placeholder markup');
  out=replaceOne(out,'<script src="script.js"></script>','<!-- Native Netlify form: do not intercept the browser POST with the Node/SMS script. -->');
  out=replaceOne(out,'<p id="form-status" role="status" aria-live="polite" style="grid-column:1/-1"></p>','<p class="small" style="grid-column:1/-1">For urgent service, text us directly. This form is for service requests, not an emergency dispatch guarantee.</p>');
  return replaceOne(out,'<a id="email-fallback" class="btn" href="mailto:edwardlchiarini@gmail.com" hidden>Open request in your email app</a>','<a class="btn" href="mailto:edwardlchiarini@gmail.com">Open your email app instead</a>');
}
function verify(out, success) {
  const assert=(condition,message)=>{if(!condition)throw new Error(message);};
  const form=out.match(/<form id="contact-form"[\s\S]*?<\/form>/)?.[0]||"";
  assert(form.includes('method="POST" action="/contact-received.html"'),"native POST action");
  assert(form.includes('data-netlify="true"')&&form.includes('name="wrtpros-service-request"'),"form registration");
  assert(form.includes('name="form-name" value="wrtpros-service-request"'),"matching hidden form name");
  assert(form.includes('netlify-honeypot="bot-field"')&&form.includes('name="bot-field"'),"matching honeypot");
  for(const field of ["name","phone","email","service","message"])assert(form.includes('name="'+field+'"'),"missing "+field);
  assert(!out.includes('src="script.js"')&&!form.includes('/api/contact'),"old API interceptor removed");
  assert(form.includes("sms:+12149787488")&&form.includes("mailto:edwardlchiarini@gmail.com"),"direct fallbacks");
  assert(form.includes("<option>Hardwood Repair / Refinishing</option>"),"hardwood service");
  const organizations = [...out.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(match => JSON.parse(match[1])).filter(value => value["@type"] === "Organization");
  assert(organizations.length === 1 && organizations[0].name === "WRTPros" &&
    organizations[0].url === "https://wrtpros.com/" &&
    organizations[0].telephone === "+1-214-978-7488","organization identity and contact");
  assert(form.includes("Holiday Light Installation"),"holiday service");
  assert(success.includes('name="robots" content="noindex"')&&success.includes("sms:+12149787488"),"confirmation page");
  assert(form.includes("Please do not enter policy numbers"),"data minimization");
}
const success = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>Service request | WRTPros</title><link rel=\"stylesheet\" href=\"/assets/css/style.css\"></head>\n<body><main class=\"container\"><section class=\"card hero-card\" style=\"margin:2rem auto;padding:2rem;max-width:42rem\"><h1>Thank you for your service request</h1><p>For urgent water damage or if you do not receive a response, text WRTPros directly. This page does not confirm that a technician has been dispatched.</p><p><a class=\"btn primary\" href=\"sms:+12149787488\">Text WRTPros</a> <a class=\"btn\" href=\"/#contact\">Return to contact page</a></p></section></main></body></html>\n";
const html = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
const out = transform(html);
verify(out, success);
let failedClosed = false;
try { transform(html.replace('action="/api/contact"', 'action="/changed"')); } catch { failedClosed = true; }
if (!failedClosed) throw new Error('Expected changed source to fail closed.');
if (process.argv.includes('--check')) {
  console.log('Static form markup checks and fail-closed test passed. No files written.');
} else {
  if (fs.existsSync(dest)) throw new Error('dist-netlify already exists; remove only the previous generated output before rebuilding.');
  fs.cpSync(src, dest, { recursive: true, errorOnExist: true, force: false, filter: shouldCopy });
  for (const file of excludedRootFiles) {
    if (fs.existsSync(path.join(dest, file))) throw new Error('Unexpected legacy output: ' + file);
  }
  fs.writeFileSync(path.join(dest, 'index.html'), out);
  fs.writeFileSync(path.join(dest, 'contact-received.html'), success);
  require('node:child_process').execFileSync(process.execPath, [path.join(__dirname, 'verify-netlify-static.js'), dest], { stdio: 'inherit' });
  console.log('Built dist-netlify. Do not publish before verifying source parity, billing, registered form, synthetic receipt and owner notification.');
}
