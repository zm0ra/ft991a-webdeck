// SPDX-License-Identifier: GPL-3.0-only
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, copyFile, rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const output=join(root,'static','wasm');
const go=process.env.GO_BIN || 'go';
const env={...process.env,GOTOOLCHAIN:'local',GOWORK:'off',GOPROXY:'off',GOSUMDB:'off',CGO_ENABLED:'0',GOFLAGS:'-mod=readonly'};
const goroot=execFileSync(go,['env','GOROOT'],{env,encoding:'utf8'}).trim();
const compiler=execFileSync(go,['version'],{env,encoding:'utf8'}).trim();
let license=join(goroot,'LICENSE');
let licenseSource='GOROOT/LICENSE';
try {await readFile(license);} catch {license=join(dirname(goroot),'LICENSE');licenseSource='GOROOT/../LICENSE (same installed Go package)';await readFile(license);}
await mkdir(output,{recursive:true});
const temporary=join(output,`.modem-${process.pid}.wasm`);
try {
 execFileSync(go,['build','-buildvcs=false','-trimpath','-ldflags=-s -w','-o',temporary,'./cmd/modem'],{cwd:join(root,'core'),env:{...env,GOOS:'js',GOARCH:'wasm'},stdio:'inherit'});
 await rename(temporary,join(output,'modem.wasm'));
 let runtime=join(goroot,'lib','wasm','wasm_exec.js');
 try {await readFile(runtime);} catch {runtime=join(goroot,'misc','wasm','wasm_exec.js');}
 await copyFile(runtime,join(output,'wasm_exec.js'));
 await copyFile(license,join(output,'GO-LICENSE.txt'));
 const files=[];
 for(const name of ['modem.wasm','wasm_exec.js','GO-LICENSE.txt']){
  const bytes=await readFile(join(output,name));files.push({name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
 }
 await writeFile(join(output,'manifest.json'),`${JSON.stringify({abiVersion:1,compiler,runtimeSource:runtime.startsWith(join(goroot,'lib'))?'GOROOT/lib/wasm/wasm_exec.js':'GOROOT/misc/wasm/wasm_exec.js',licenseSource,files},null,2)}\n`);
 console.log(JSON.stringify({abiVersion:1,compiler,files}));
} finally {await rm(temporary,{force:true});}
execFileSync('python3', [join(root, 'scripts', 'build-ftx.py')], { cwd: root, stdio: 'inherit' });
