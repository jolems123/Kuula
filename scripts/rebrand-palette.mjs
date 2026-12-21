// Approved Kuula B/Growth palette migration. Semantic green/red/amber statuses are not replaced.
import fs from "node:fs";
import path from "node:path";
const map = {
  "087148":"103B70","145337":"103B70","184b32":"103B70","173b2a":"132C48","0b5033":"103B70","173c29":"132C48","0b5e3a":"1768B5","064a2e":"103B70","04351f":"0C2D54","0f7045":"1768B5","168052":"1768B5",
  "062d1c":"0C2D54","073b26":"103B70","08452b":"103B70","071d13":"0B2343","0b2b1d":"103B70",
  "113b29":"183F6B","153526":"183B63","102d21":"12355C","315543":"35587C","3aa66d":"47B8DC","67c58e":"47B8DC",
  "dff2e9":"E2EFFB","f3faf7":"F1F7FC","f8faf9":"F8FAFC","f5f8f6":"F4F7FA","f6f8f7":"F5F8FB",
  "eaf3ee":"E6EFF8","edf4f0":"EDF3F9","e8f3ed":"E6F0FA","e7ede9":"E3EAF1","edf7f1":"EDF5FC",
  "f1f5f3":"F0F4F8","dce7e1":"DAE4EE","e3ebe6":"DFE7F0","eef3f0":"EEF3F8","d6dfda":"D5DFEA",
  "e9f0e8":"E9F1F8","d5dfd3":"D5E0EC","dce6e0":"DCE5EE","dfe8e3":"DFE7F0","cbd8d1":"CBD7E4",
  "13251c":"132C48","13241b":"132C48","13261c":"132C48","3f5548":"435A70","3d4c44":"3D5066",
  "68766f":"66788C","64736b":"64748B","425149":"42556C","263a30":"263D55","8c9892":"8996A7",
  "f2c94c":"D5AC45","f2d77b":"E7C875","e9b92f":"C89A2E","d6a92d":"D5AC45","b98d16":"986C10","fff7d8":"FFF6DE",
  "f6d56b":"E9C66D","ffe18a":"F0D28B","ffd766":"EAC56B","d9a81e":"D5AC45",
};
const rgb = [
  [[4,53,31],[12,45,84]],[[11,94,58],[23,104,181]],[[6,74,46],[16,59,112]],
  [[15,112,69],[23,104,181]],[[242,201,76],[213,172,69]],[[19,37,28],[19,44,72]],
];
function transform(file) {
  if (!/\.(tsx?|css|html|json|webmanifest|xml|mjs)$/.test(file)) return;
  let old=fs.readFileSync(file,"utf8"), value=old.replace(/#([0-9a-f]{6})(?![0-9a-f])/gi,(full,key)=>map[key.toLowerCase()]?"#"+map[key.toLowerCase()]:full);
  for (const [from,to] of rgb) value=value.replace(new RegExp("(rgba?\\(\\s*)"+from.join("\\s*,\\s*")+"(?=\\s*[,\\)])","gi"),"$1"+to.join(","));
  if(old!==value) fs.writeFileSync(file,value);
}
function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,item.name);if(item.isDirectory())walk(full);else transform(full);}}
walk("src"); walk("public/site");
for(const file of ["index.html","public/manifest.webmanifest","capacitor.config.ts","android/app/src/main/res/values/ic_launcher_background.xml","android/app/src/main/res/values/styles.xml","scripts/build-site.mjs","scripts/generate-brand-assets.mjs"]) transform(file);
