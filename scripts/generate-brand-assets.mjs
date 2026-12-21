// Render the approved vector master with Inkscape. Retain each existing native
// asset's dimensions, including the iOS scale variants and Android densities.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "kuula-growth-"));
const icon = fs.readFileSync("public/kuula-icon.svg", "utf8");
const logo = fs.readFileSync("public/kuula-logo.svg", "utf8");
const files = [];
function walk(dir) { for (const e of fs.readdirSync(dir,{withFileTypes:true})) {const p=path.join(dir,e.name); if(e.isDirectory())walk(p); else if(/\.png$/.test(p))files.push(p);}}
walk("android/app/src/main/res");walk("ios/App/App/Assets.xcassets");
for(const dir of ["assets","public","src/imports"])for(const f of fs.readdirSync(dir))if(/^(kuula-|favicon-|apple-touch-icon).*\.png$/.test(f))files.push(path.join(dir,f));
const cache=new Map();
for(const f of files){
  if(!/kuula-|favicon-|apple-touch-icon|ic_launcher|AppIcon|[Ss]plash|Default@/.test(f))continue;
  const raw=fs.readFileSync(f);if(raw.toString("hex",0,8)!=="89504e470d0a1a0a")continue;
  let w=raw.readUInt32BE(16),h=raw.readUInt32BE(20);
  let kind=/kuula-logo/.test(f)?"logo":/splash|Default@/i.test(f)?"splash":/foreground/.test(f)?"foreground":"icon";
  if(kind==="logo"){w=640;h=214;}
  const night=/night|ink|dark|-1\.png/.test(f);
  const key=[kind,w,h,night].join("-");
  if(!cache.has(key)){
    const mark='<g><path fill="#fff" d="M0 80 65 31V147L0 200Z"/><path fill="#D5AC45" d="M77 76 177 0V52L77 128Z"/><path fill="#fff" d="M75 146 125 107 200 200H116Z"/></g>';
    const opaque=kind==="icon" && /ios\/|AppIcon/.test(f);
    let svg=kind==="logo"?logo:kind==="icon"?icon:kind==="foreground"?'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><g transform="translate(272 272) scale(2.4)">'+mark+'</g></svg>':`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${night?"#0C2D54":"#103B70"}"/><g transform="translate(${w/2-Math.min(w,h)*.095} ${h/2-Math.min(w,h)*.16}) scale(${Math.min(w,h)*.19/200})">${mark}</g><text x="${w/2}" y="${h/2+Math.min(w,h)*.12}" text-anchor="middle" fill="#fff" font-family="Inter,Arial,sans-serif" font-size="${Math.min(w,h)*.09}" font-weight="750">Kuula</text></svg>`;
    if(kind==="icon")svg=svg.replace('rx="225"','rx="0"');
    const source=path.join(temp,key+".svg"),output=path.join(temp,key+".png");
    fs.writeFileSync(source,svg);execFileSync("inkscape",[source,"--export-type=png","--export-filename="+output,"--export-width="+w,"--export-height="+h],{stdio:"ignore"});
    cache.set(key,output);
  }
  fs.copyFileSync(cache.get(key),f);
}
const inventory=JSON.parse(fs.readFileSync("assets/brand/inventory.json","utf8"));
for(const item of Object.values(inventory.canonical))item.sha256=createHash("sha256").update(fs.readFileSync(item.path)).digest("hex");
inventory.identity="B / Growth — #103B70, #1768B5, #47B8DC, #D5AC45";
fs.writeFileSync("assets/brand/inventory.json",JSON.stringify(inventory,null,2)+"\n");
fs.rmSync(temp,{recursive:true,force:true});
console.log("Generated approved Growth assets for web, Android and iOS");
