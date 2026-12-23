// Read-only verification of generated Netlify output. No deploy, dependencies, or network requests.
// Usage: node scripts/verify-netlify-static.js [output-directory]
const fs = require("node:fs");
const path = require("node:path");
function verifyLeadDestinations(docs) {
  const issues=[];
  const pages=["index.html","pages/gallery.html","xmas/index.html","contact-received.html"];
  const expectedEmail="edwardlchiarini@gmail.com";
  const expectedSms="+12149787488";
  for(const page of pages){
    const html=docs[page]||"";
    const emails=[...html.matchAll(/\bhref\s*=\s*["']mailto:([^"'?]+)(?:\?[^"']*)?["']/gi)].map(m=>m[1].toLowerCase());
    const sms=[...html.matchAll(/\bhref\s*=\s*["']sms:([^"'?]+)(?:\?[^"']*)?["']/gi)].map(m=>m[1]);
    if(page!=="contact-received.html"&&!emails.includes(expectedEmail))issues.push(page+": missing approved email fallback");
    if(emails.some(email=>email!==expectedEmail))issues.push(page+": unexpected email destination");
    // Holiday SMS is not approved independently; use existing email fallback in draft.
    if(page==="xmas/index.html"){
      if(sms.length)issues.push(page+": SMS destination requires separate approval");
    }else{
      if(!sms.includes(expectedSms))issues.push(page+": missing approved SMS fallback");
      if(sms.some(number=>number!==expectedSms))issues.push(page+": unexpected SMS destination");
    }
  }
  const mapScript=docs["assets/js/site.js"]||"";
  const mapSms=[...mapScript.matchAll(/sms:([+\d]+)/g)].map(m=>m[1]);
  if(!mapSms.length||mapSms.some(number=>number!==expectedSms))issues.push("assets/js/site.js: missing or unexpected map SMS destination");
  return issues;
}
function isExplicitHomeIndex(raw,dest) {
  return dest?.file === "index.html" && /(?:^|\/)index\.html$/i.test(raw.trim().split(/[?#]/,1)[0]);
}
function verifyRecoveryRedirects(files, raw) {
  const issues = [];
  const expected = new Map([["/gallery","/pages/gallery.html"],["/gallery.html","/pages/gallery.html"],["/site","/"],["/site/index.html","/"]]);
  const seen = new Set();
  for (const line of raw.split(/\r?\n/)) {
    const rule = line.trim();
    if (!rule || rule.startsWith("#")) continue;
    const [from,to,status,...extra] = rule.split(/\s+/);
    if (!expected.has(from) || seen.has(from) || expected.get(from) !== to || status !== "302" || extra.length) {
      issues.push("Unexpected or duplicate recovery redirect: " + rule);
    }
    seen.add(from);
  }
  for (const from of expected.keys()) if (!seen.has(from)) issues.push("Missing recovery redirect: " + from);
  if (files.has("site/index.html")) issues.push("Legacy nested homepage present; publish the built root directory only");
  return issues;
}
function validateStatic(names, docs) {
  const files = new Set(names);
  const issues = [...verifyLeadDestinations(docs), ...verifyRecoveryRedirects(files, docs["_redirects"] || "")];
  let links = 0, anchors = 0, sitemapEntries = 0;
  const origin = "https://wrtpros.com";
  const required = ["_redirects","index.html","xmas/index.html","pages/gallery.html","handlehunt/index.html","handlehunt/app.js","handlehunt/styles.css","assets/css/style.css","assets/images/logo.svg","assets/js/site.js","contact-received.html","robots.txt","sitemap.xml"];
  for (const file of required) if (!files.has(file)) issues.push("Missing required file: " + file);
  for (const file of files) if (["CNAME","README.txt","script.js"].includes(file)||/\.php$/i.test(file)) issues.push("Legacy file present: "+file);
  const ids = {};
  for(const [file,html] of Object.entries(docs)) if(file.endsWith(".html")){
    ids[file] = new Set();
    for(const match of html.matchAll(/\s+id\s*=\s*["']([^"']+)["']/gi)){
      if(ids[file].has(match[1]))issues.push(file+": duplicate id "+match[1]);
      ids[file].add(match[1]);
    }
  }
  function resolve(file, raw) {
    let url = raw.trim().replace(/&amp;/g,"&");
    if(url.startsWith(origin+"/") || url===origin)url=url.slice(origin.length)||"/";
    else if(/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url))return null;
    const i=url.indexOf("#"),hash=i<0?"":url.slice(i+1);
    const pathname=(i<0?url:url.slice(0,i)).split("?")[0];
    if(!pathname)return {file,hash};
    const dir=file.includes("/")?file.slice(0,file.lastIndexOf("/")+1):"";
    const joined=pathname.startsWith("/")?pathname.slice(1):dir+pathname;
    const stack=[];
    for(const part of joined.split("/")){
      if(!part||part===".")continue;
      if(part===".."){if(!stack.length)return {file:"[outside build]",hash};stack.pop();}
      else stack.push(part);
    }
    let dest=stack.join("/");
    if(!dest||pathname.endsWith("/"))dest+=(dest?"/":"")+"index.html";
    else if(!files.has(dest)&&files.has(dest+"/index.html"))dest+="/index.html";
    return {file:dest,hash};
  }
  for(const [file,html] of Object.entries(docs))if(file.endsWith(".html")){
    for(const m of html.matchAll(/\s+(?:href|src|action)\s*=\s*["']([^"']+)["']/gi)){
      const dest=resolve(file,m[1]);if(!dest)continue;links++;
      if(/^\s+href\s*=/i.test(m[0]) && isExplicitHomeIndex(m[1],dest))issues.push(file+": noncanonical homepage link "+m[1]+"; use / instead");
      if(!files.has(dest.file))issues.push(file+": missing "+m[1]+" -> "+dest.file);
      else if(dest.hash&&dest.file.endsWith(".html")){
        anchors++;
        if(!ids[dest.file]?.has(dest.hash))issues.push(file+": missing anchor "+m[1]);
      }
    }
  }
  const sitemap=docs["sitemap.xml"]||"";
  const canonicalPages=new Set();
  for(const m of sitemap.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/g)){
    sitemapEntries++;
    if(!m[1].startsWith(origin+"/")){issues.push("Invalid sitemap origin: "+m[1]);continue;}
    const dest=resolve("index.html",m[1]);
    if(!dest||!files.has(dest.file)){issues.push("Missing sitemap target: "+m[1]);continue;}
    if(canonicalPages.has(dest.file))issues.push("Duplicate sitemap target: "+dest.file);
    canonicalPages.add(dest.file);
    const html=docs[dest.file]||"";
    const canonical=html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i)?.[1];
    if(canonical!==m[1])issues.push("Canonical mismatch: "+dest.file);
    if(/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html))issues.push("Noindex sitemap page: "+dest.file);
  }
  for(const page of ["index.html","pages/gallery.html","xmas/index.html"])if(!canonicalPages.has(page))issues.push("Missing sitemap page: "+page);
  if(!(docs["robots.txt"]||"").includes("Sitemap: "+origin+"/sitemap.xml"))issues.push("Missing sitemap reference in robots.txt");
  const form=(docs["index.html"]||"").match(/<form id="contact-form"[\s\S]*?<\/form>/)?.[0]||"";
  for(const fragment of ['data-netlify="true"','name="wrtpros-service-request"','name="form-name" value="wrtpros-service-request"','netlify-honeypot="bot-field"','name="bot-field"','action="/contact-received.html"'])if(!form.includes(fragment))issues.push("Native form missing "+fragment);
  if(!(docs["contact-received.html"]||"").includes('name="robots" content="noindex"'))issues.push("Confirmation page must be noindex");
  return {files:files.size,htmlPages:Object.keys(ids).length,links,anchors,sitemapEntries,issues};
}

function main() {
  const root = path.resolve(process.argv[2] || path.join(__dirname, "..", "dist-netlify"));
  const names = [];
  const docs = {};
  function walk(dir) {
    for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
      const full=path.join(dir,item.name);
      if(item.isSymbolicLink())throw new Error("Unexpected symlink in build: "+full);
      if(item.isDirectory())walk(full);
      else if(item.isFile()){
        const name=path.relative(root,full).split(path.sep).join("/");
        names.push(name);
        if(/\.(html|xml|txt)$/i.test(name)||name==="assets/js/site.js"||name==="_redirects")docs[name]=fs.readFileSync(full,"utf8");
      }
    }
  }
  walk(root);
  const result=validateStatic(names,docs);
  console.log(JSON.stringify(result,null,2));
  if(result.issues.length)process.exitCode=1;
}
if(require.main===module)main();
module.exports={validateStatic};
