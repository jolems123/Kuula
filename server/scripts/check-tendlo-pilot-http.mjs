// Isolated HTTP acceptance harness: actual lab router and migrations; test-only auth and Prisma adapter.
// No network calls beyond loopback, no real database, no credentials or payments.
// See docs/TENDLO_RENT_ADVANCE.md for the temporary dependency setup.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, symlinkSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.env.TENDLO_TEST_DEPS) throw Error("Set TENDLO_TEST_DEPS to a temporary directory containing test dependencies");
const deps = resolve(process.env.TENDLO_TEST_DEPS);
const requireFromDeps = createRequire(join(deps, "package.json"));
const ts = requireFromDeps("typescript");
const dir = mkdtempSync(join(deps, "tendlo-pilot-http-"));
const files = {
  "package.json": [
    "{\"type\":\"module\"}\n"
  ].join(""),
  "node_modules/@prisma/client/package.json": [
    "{\"name\":\"@prisma/client\",\"type\":\"module\",\"exports\":\"./index.js\"}\n"
  ].join(""),
  "node_modules/@prisma/client/index.js": [
    "export const Prisma={sql:(strings,...values)=>({text:strings.reduce((s,x,i)=>s+x+(i<values.length?'$'+(i+1):''),''),values})};\n"
  ].join(""),
  "lib/prisma.js": [
    "const adapter=db=>({\n",
    " $queryRaw:async q=>(await db.query(q.text,q.values)).rows,\n",
    " $executeRaw:async q=>(await db.query(q.text,q.values)).affectedRows,\n",
    " $transaction:async f=>db.transaction(tx=>f(adapter(tx)))\n",
    "});\n",
    "export default new Proxy({}, {get:(_,key)=>adapter(globalThis.db)[key]});\n"
  ].join(""),
  "middleware/auth.js": [
    "import {AppError} from './error-handler.js';\n",
    "export const authenticateToken=(req,_res,next)=>{const actor=req.headers.authorization;if(!actor)throw new AppError('unauthenticated',401);req.user={userId:actor};next();};\n",
    "export const requirePermissions=(...perms)=>(req,_res,next)=>{if(!req.user.userId.startsWith('admin:'))throw new AppError('forbidden',403);next();};\n"
  ].join(""),
  "middleware/error-handler.js": [
    "export class AppError extends Error {constructor(message,status){super(message);this.status=status;}}\n"
  ].join(""),
  "integration.mjs": [
    "import assert from 'node:assert/strict';\n",
    "import fs from 'node:fs';\n",
    "import {PGlite} from '@electric-sql/pglite';\n",
    "import express from 'express';\n",
    "import {tendloRentLabRouter} from './routes/tendlo-rent-lab.js';\n",
    "import {checks} from './lib/tendlo-rent-pilot.js';\n",
    "const db=globalThis.db=new PGlite();\n",
    "for(let i=0;i<2;i++) for(const f of ['lab.sql','pilot.sql'])await db.exec(fs.readFileSync(new URL(f,import.meta.url),'utf8'));\n",
    "await db.exec(\"CREATE TABLE wallets(id text,balance bigint); INSERT INTO wallets VALUES('sentinel',12345); CREATE TABLE loans(id text)\");\n",
    "const app=express();app.use(express.json());app.use('/lab',tendloRentLabRouter);app.use((e,_q,r,_n)=>{if(!e.status)console.error(e);r.status(e.status||500).json({error:e.message});});\n",
    "const server=app.listen(0,'127.0.0.1');if(!server.listening)await new Promise(r=>server.once('listening',r));\n",
    "const base='http://127.0.0.1:'+server.address().port+'/lab',maker='admin:maker',checker='admin:checker';\n",
    "let tests=0;async function req(path,actor,body,status){\n",
    " const response=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(actor?{authorization:actor}:{})},body:body?JSON.stringify(body):undefined});\n",
    " const j=await response.json();assert.equal(response.status,status,path+': '+JSON.stringify(j));tests++;return j;\n",
    "}\n",
    "const sim=x=>({...x,simulation:true});\n",
    "const assumptions={monthlyRent:500000,months:12,discountBps:1000,serviceBps:300,annualCapitalBps:1500,collectionBps:300,payoutCost:5000,monthlyOps:10000,missedMonths:1};\n",
    "const evidence=Object.fromEntries(checks.map((k,i)=>[k,'SIM-EVIDENCE-'+i]));\n",
    "const inputs={income:2000000,essentials:500000,existingDebt:100000,buffer:100000,maxRentBps:4000,minResidual:200000,tendloShareBps:4000,evidence};\n",
    "try {\n",
    " delete process.env.TENDLO_RENT_LAB_ENABLED;\n",
    " assert.equal((await req('',maker,null,200)).enabled,false);\n",
    " await req('/portfolio',maker,null,503);\n",
    " await req('/runs',maker,sim({assumptions,pilotRequired:true}),503);\n",
    " process.env.TENDLO_RENT_LAB_ENABLED='true';\n",
    " await req('/portfolio',null,null,401);\n",
    " await req('/portfolio','tenant',null,403);\n",
    " await req('/budget',maker,{cap:6000000},400);\n",
    " await req('/budget',maker,sim({cap:6000000}),200);\n",
    " const {id}=await req('/runs',maker,sim({assumptions,pilotRequired:true}),201);\n",
    " const r='/runs/'+id;\n",
    " await req(r+'/transition',maker,sim({action:'reserve'}),409);\n",
    " await req(r+'/pilot',checker,sim({inputs}),409);\n",
    " await req(r+'/pilot',maker,sim({inputs:{...inputs,customerId:'real'}}),400);\n",
    " const {pilot}=await req(r+'/pilot',maker,sim({inputs}),200);\n",
    " assert.equal(pilot.snapshot.outcome,'test_policy_pass');\n",
    " assert.equal((await req(r+'/pilot',maker,sim({inputs}),200)).pilot.snapshot_hash,pilot.snapshot_hash);\n",
    " await req(r+'/pilot',maker,sim({inputs:{...inputs,income:3000000}}),409);\n",
    " await req(r+'/pilot/signoff',maker,sim({hash:pilot.snapshot_hash}),409);\n",
    " await req(r+'/pilot/signoff',checker,sim({hash:'wrong'}),409);\n",
    " await req(r+'/transition',maker,sim({action:'reserve'}),409);\n",
    " await req(r+'/pilot/signoff',checker,sim({hash:pilot.snapshot_hash}),200);\n",
    " await req(r+'/pilot/signoff',checker,sim({hash:pilot.snapshot_hash}),200);\n",
    " await req(r+'/transition',maker,sim({action:'reserve'}),200);\n",
    " await req(r+'/transition',maker,sim({action:'simulate_funding'}),409);\n",
    " await req(r+'/transition',checker,sim({action:'simulate_funding'}),200);\n",
    " await req(r+'/as-of',checker,sim({month:2}),200);\n",
    " const receipt=await req(r+'/receipts',maker,sim({reference:'SIM-RENT-0001',amount:515000}),200);\n",
    " const rec=r+'/receipts/'+receipt.id;\n",
    " await req(rec+'/reconcile',checker,sim({action:'match',observed:515000}),409);\n",
    " const fixture={eventId:'SIM-EVENT-0001',reference:'SIM-RENT-0001',currency:'UGX',status:'failed',amount:515000};\n",
    " await req(rec+'/provider-fixture',maker,sim({fixture}),409);\n",
    " assert.equal((await req(rec+'/provider-fixture',checker,sim({fixture}),200)).fixture.result,'not_settled');\n",
    " await req(rec+'/reconcile',checker,sim({action:'match',observed:515000}),409);\n",
    " await req(rec+'/provider-fixture',checker,sim({fixture:{...fixture,status:'success'}}),409);\n",
    " await req(rec+'/provider-fixture',checker,sim({fixture:{...fixture,eventId:'SIM-EVENT-0002',status:'success',amount:500}}),200);\n",
    " await req(rec+'/reconcile',checker,sim({action:'match',observed:515000}),409);\n",
    " const success={...fixture,eventId:'SIM-EVENT-0003',status:'success'};\n",
    " await req(rec+'/provider-fixture',checker,sim({fixture:success}),200);\n",
    " await req(rec+'/provider-fixture',checker,sim({fixture:success}),200);\n",
    " await req(rec+'/reconcile',maker,sim({action:'match',observed:515000}),409);\n",
    " await req(rec+'/reconcile',checker,sim({action:'match',observed:515000}),200);\n",
    " const p=await req('/portfolio',maker,null,200);\n",
    " assert.equal(p.arrears,515000);assert.equal(p.collected,515000);assert.equal(p.atRiskScheduled,5665000);\n",
    " const d=await req(r,checker,null,200);\n",
    " assert.equal(d.fixtures.length,3);assert.equal(d.pilot.checker,checker);\n",
    " await req(r+'/transition',checker,sim({action:'complete'}),409);\n",
    " await req(rec+'/reverse',checker,sim({reason:'Simulated correction of matched fixture'}),200);\n",
    " assert.equal((await req('/portfolio',maker,null,200)).collected,0);\n",
    " const low=(await req('/runs',maker,sim({assumptions,pilotRequired:true}),201)).id;\n",
    " const lowPath='/runs/'+low;\n",
    " assert.equal((await req(lowPath+'/pilot',maker,sim({inputs:{...inputs,income:500000}}),200)).pilot.snapshot.outcome,'test_hold');\n",
    " await req(lowPath+'/pilot/signoff',checker,sim({hash:(await req(lowPath,maker,null,200)).pilot.snapshot_hash}),409);\n",
    " await req(lowPath+'/transition',maker,sim({action:'reserve'}),409);\n",
    " await req(lowPath+'/transition',maker,sim({action:'cancel'}),200);\n",
    " const legacy=(await req('/runs',maker,sim({assumptions}),201)).id;\n",
    " await req('/runs/'+legacy+'/transition',maker,sim({action:'reserve'}),409);\n",
    " const final=await req(r+'/receipts',maker,sim({reference:'SIM-RENT-0002',amount:6180000}),200);\n",
    " const finalPath=r+'/receipts/'+final.id;\n",
    " await req(finalPath+'/provider-fixture',checker,sim({fixture:{eventId:'SIM-EVENT-0004',reference:'SIM-RENT-0002',currency:'UGX',status:'success',amount:6180000}}),200);\n",
    " await req(finalPath+'/reconcile',checker,sim({action:'match',observed:6180000}),200);\n",
    " await req(r+'/as-of',checker,sim({month:12}),200);\n",
    " await req(r+'/transition',checker,sim({action:'complete'}),200);\n",
    " assert.equal((await req('',maker,null,200)).budget.reserved,0);\n",
    " const completed=await req('/portfolio',maker,null,200);\n",
    " assert.equal(completed.completed,1);assert.equal(completed.arrears,0);assert.equal(completed.outstanding,0);\n",
    " assert.equal((await db.query('SELECT balance::text AS b FROM wallets')).rows[0].b,'12345');\n",
    " assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM loans')).rows[0].n,0);\n",
    " for(const table of ['tendlo_rent_pilot_reviews','tendlo_rent_pilot_signoffs','tendlo_rent_pilot_fixtures'])await assert.rejects(()=>db.exec('DELETE FROM '+table),/append-only/);\n",
    " console.log('PASS '+tests+' HTTP assertions, synthetic maker/checker, immutable evidence, affordability hold, capital cap, fixture failure/replay/mismatch, reconciliation/reversal, portfolio and untouched real ledgers');\n",
    "} finally {server.close();await db.close();}\n"
  ].join("")
};
try {
  for (const [name, content] of Object.entries(files)) {
    const target=join(dir,name);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,content);
  }
  for (const [src, dest] of [["express","express"],["@electric-sql","@electric-sql"]]) {
    symlinkSync(join(deps,"node_modules",src),join(dir,"node_modules",dest),"dir");
  }
  for (const f of ["lib/tendlo-rent-lab","lib/tendlo-rent-pilot","routes/tendlo-rent-lab"]) {
    const code=readFileSync(join(serverRoot,"src",f+".ts"),"utf8");
    const result=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
    if (result.diagnostics?.length) throw Error(JSON.stringify(result.diagnostics));
    mkdirSync(dirname(join(dir,f+".js")),{recursive:true});
    writeFileSync(join(dir,f+".js"),result.outputText);
  }
  copyFileSync(join(serverRoot,"prisma/migrations/20261227210000_tendlo_rent_lab/migration.sql"),join(dir,"lab.sql"));
  copyFileSync(join(serverRoot,"prisma/migrations/20261228210000_tendlo_rent_pilot/migration.sql"),join(dir,"pilot.sql"));
  const result=spawnSync(process.execPath,[join(dir,"integration.mjs")],{stdio:"inherit"});
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
} finally {rmSync(dir,{recursive:true,force:true});}
