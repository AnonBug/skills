#!/usr/bin/env node
import fs from 'node:fs/promises';
import {createReadStream, createWriteStream} from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';

const types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.avif':'image/avif','.svg':'image/svg+xml','.ktx2':'image/ktx2','.glb':'model/gltf-binary','.gltf':'model/gltf+json','.obj':'text/plain','.mtl':'text/plain','.ply':'application/octet-stream','.splat':'application/octet-stream','.sog':'application/zip','.dam':'application/octet-stream','.bin':'application/octet-stream','.json':'application/json','.xml':'application/xml','.mp4':'video/mp4','.webm':'video/webm','.mp3':'audio/mpeg','.ogg':'audio/ogg','.wav':'audio/wav','.zip':'application/zip'};
const hash=value=>createHash('sha256').update(value).digest('hex');
export const mimeFor=file=>types[path.posix.extname(file).toLowerCase()]||'application/octet-stream';
export const sourceHash=a=>hash(a.local ? `local:${a.sha256}` : a.identity||a.url);
export function relativeFile(value){
  if(typeof value!=='string'||!value||value.includes('\\')||/[\x00-\x1f:?*<>|]/.test(value)||value.startsWith('/')||value.split('/').some(p=>!p||p==='.'||p==='..'||p.startsWith('.')))throw new Error('Invalid relative asset path');
  return value;
}
export function publicUrl(value){const u=new URL(value);return u.origin+u.pathname;}
export async function readJson(file,maxBytes=256*1024*1024){
  if((await fs.stat(file)).size>maxBytes)throw new Error('JSON input exceeds limit; export a filtered capture');
  return JSON.parse(await fs.readFile(file,'utf8'));
}
export async function writeJson(file,data){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const temp=`${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temp,JSON.stringify(data,null,2)+'\n',{mode:0o600});
  await fs.rename(temp,file);
}
export function validateManifest(m){
  if(m.version!==1||!m.source?.pageUrl||!Array.isArray(m.assets)||!Array.isArray(m.allowedHosts))throw new Error('Unsupported manifest');
  const page=new URL(m.source.pageUrl);if(!['https:','http:'].includes(page.protocol)||page.username||page.password)throw new Error('Invalid source page');
  const ids=new Set(),paths=new Set();
  for(const a of m.assets){
    if(!/^[a-zA-Z0-9_.-]+$/.test(a.id||''))throw new Error('Invalid asset ID');
    relativeFile(a.path);const canonical=a.path.normalize('NFC').toLowerCase();
    if(ids.has(a.id)||paths.has(canonical))throw new Error('Duplicate asset ID or path');
    ids.add(a.id);paths.add(canonical);
    if(a.sha256!==undefined&&!/^[a-f0-9]{64}$/.test(a.sha256))throw new Error('Invalid expected SHA256');
    if(a.expectedBytes!==undefined&&(!Number.isSafeInteger(a.expectedBytes)||a.expectedBytes<1))throw new Error('Invalid expected size');
    if(a.identity!==undefined&&(typeof a.identity!=='string'||!a.identity))throw new Error('Invalid stable identity');
    if(a.requires!==undefined&&(!Array.isArray(a.requires)||a.requires.some(id=>typeof id!=='string')))throw new Error('Invalid dependencies');
    if(a.local){if(!a.sha256||a.url)throw new Error('Local derivatives require a hash and no URL');}
    else {
      const u=new URL(a.url);
      if(!['https:','http:'].includes(u.protocol)||u.username||u.password||!m.allowedHosts.includes(u.host))throw new Error('Asset URL outside allowed hosts');
    }
    if(a.contentType!==undefined&&!/^[\w.+-]+\/[\w.+-]+$/.test(a.contentType))throw new Error('Invalid MIME type');
  }
  for(const a of m.assets)if(a.requires?.some(id=>!ids.has(id)))throw new Error('Unknown derivative dependency');
  return m;
}
export async function safeFile(root,relative){
  relativeFile(relative);root=path.resolve(root);await fs.mkdir(root,{recursive:true});
  if((await fs.lstat(root)).isSymbolicLink())throw new Error('Symlink output root rejected');
  const pieces=relative.split('/');let current=root;
  for(let i=0;i<pieces.length;i++){
    current=path.join(current,pieces[i]);
    const info=await fs.lstat(current).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(info?.isSymbolicLink())throw new Error('Symlink asset path rejected');
    if(i<pieces.length-1){if(info&&!info.isDirectory())throw new Error('Asset parent is not a directory');if(!info)await fs.mkdir(current,{recursive:true});if((await fs.lstat(current)).isSymbolicLink())throw new Error('Symlink asset parent rejected');}
    else if(info&&!info.isFile())throw new Error('Asset destination is not a file');
  }
  return current;
}
export async function inspectFile(file,asset){
  const digest=createHash('sha256');let bytes=0,head=Buffer.alloc(0),tail=Buffer.alloc(0);
  for await(const chunk of createReadStream(file)){
    digest.update(chunk);bytes+=chunk.length;
    if(head.length<512)head=Buffer.concat([head,chunk.subarray(0,512-head.length)]);
    tail=Buffer.concat([tail,chunk]).subarray(-16);
  }
  if(!bytes)throw new Error('Empty asset');
  const ext=path.extname(asset.path).toLowerCase(),start=head.toString('utf8').trimStart();
  if(!['.svg','.xml'].includes(ext)&&/^(?:<!doctype\s+html|<html|<\?xml|<Error\b)/i.test(start))throw new Error('HTML/XML error body is not an asset');
  if(['.jpg','.jpeg'].includes(ext)&&(head[0]!==255||head[1]!==216||tail.at(-2)!==255||tail.at(-1)!==217))throw new Error('Invalid or incomplete JPEG');
  if(ext==='.png'&&!head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Invalid PNG');
  if(ext==='.glb'&&(head.length<12||head.toString('ascii',0,4)!=='glTF'||head.readUInt32LE(4)!==2||head.readUInt32LE(8)!==bytes))throw new Error('Invalid or incomplete GLB 2.0');
  if(ext==='.webp'&&(head.toString('ascii',0,4)!=='RIFF'||head.toString('ascii',8,12)!=='WEBP'))throw new Error('Invalid WebP');
  if(ext==='.mp4'&&head.toString('ascii',4,8)!=='ftyp')throw new Error('Unsupported MP4 header; inspect container with ffprobe');
  if(['.json','.gltf'].includes(ext))await readJson(file);
  const sha256=digest.digest('hex');
  if(asset.expectedBytes!==undefined&&bytes!==asset.expectedBytes)throw new Error('Expected size mismatch');
  if(asset.sha256&&sha256!==asset.sha256)throw new Error('Expected SHA256 mismatch');
  return {bytes,sha256};
}
export function harManifest(har,source,hosts){
  if(!hosts?.length)throw new Error('Choose the observed asset hosts with --hosts');
  const assets=[],seen=new Set();
  for(const entry of har.log?.entries||[]){
    const raw=entry.request?.url;if(!raw||entry.request.method!=='GET'||seen.has(raw))continue;
    let u;try{u=new URL(raw);}catch{continue;}
    if(!hosts.includes(u.host)||![200,206].includes(entry.response?.status))continue;
    const ext=path.posix.extname(u.pathname).toLowerCase();if(!types[ext])continue;
    seen.add(raw);
    const suffix=hash(raw).slice(0,16),stem=path.posix.basename(u.pathname,ext).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,64)||'asset';
    const contentType=mimeFor(u.pathname),kind=contentType.startsWith('image/')?'image':/^(video|audio)\//.test(contentType)?'media':['.json','.xml'].includes(ext)?'metadata':'model';
    const a={id:`har-${suffix}`,path:`${kind}/${stem}-${suffix}${ext}`,kind,url:raw,contentType,observed:{status:entry.response.status}};
    const headers=new Map((entry.response.headers||[]).map(h=>[h.name.toLowerCase(),h.value]));
    const total=entry.response.status===206?Number(headers.get('content-range')?.match(/\/(\d+)$/)?.[1]):entry.response.content?.size;
    if(Number.isSafeInteger(total)&&total>0)a.expectedBytes=total;
    assets.push(a);
  }
  if(!assets.length)throw new Error('No matching successful media requests; inspect capture and selected hosts');
  return validateManifest({version:1,source:{pageUrl:source,provider:'har'},capturedAt:new Date().toISOString(),scope:'observed-requests-only',allowedHosts:hosts,assets,omitted:[]});
}
async function loadReport(out){return readJson(path.join(out,'download-report.json')).catch(e=>{if(e.code==='ENOENT')return {version:1,files:[]};throw e;});}
async function fetchAsset(url,hosts,headersByHost,signal){
  for(let i=0;i<6;i++){
    const u=new URL(url);if(!['http:','https:'].includes(u.protocol)||!hosts.includes(u.host)||u.username||u.password)throw new Error('Redirect outside allowed hosts');
    const response=await fetch(u,{headers:headersByHost[u.host]||{},signal,redirect:'manual'});
    if([301,302,303,307,308].includes(response.status)){
      const location=response.headers.get('location');await response.body?.cancel();
      if(!location)throw new Error('Redirect without location');url=new URL(location,u).href;continue;
    }
    return response;
  }
  throw new Error('Too many redirects');
}
async function transfer(a,m,out,headersByHost,timeoutMs){
  const file=await safeFile(path.join(out,'files'),a.path);
  if(a.local)return {id:a.id,path:a.path,state:'ok',...await inspectFile(file,a),contentType:a.contentType||mimeFor(a.path),sourceHash:sourceHash(a)};
  for(let attempt=0;attempt<3;attempt++){
    const temp=file+'.'+randomUUID()+'.part';
    try{
      const response=await fetchAsset(a.url,m.allowedHosts,headersByHost,AbortSignal.timeout(timeoutMs));
      if(response.status!==200){
        await response.body?.cancel();const error=new Error(`HTTP ${response.status}`);error.httpStatus=response.status;
        error.retryable=response.status===429||response.status>=500;throw error;
      }
      const contentType=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
      if(contentType==='text/html'){await response.body?.cancel();throw new Error('HTML response is not an asset');}
      if(!response.body)throw new Error('Empty response');
      let bytes=0;
      const counter=new Transform({transform(chunk,encoding,done){bytes+=chunk.length;done(null,chunk);}});
      await pipeline(Readable.fromWeb(response.body),counter,createWriteStream(temp,{flags:'wx',mode:0o600}));
      const length=response.headers.get('content-length');
      if(!response.headers.has('content-encoding')&&length!==null&&Number(length)!==bytes)throw new Error('Response length mismatch');
      const info=await inspectFile(temp,a);await fs.rename(temp,file);
      return {id:a.id,path:a.path,state:'ok',...info,contentType:a.contentType||contentType||mimeFor(a.path),sourceHash:sourceHash(a)};
    }catch(error){
      await fs.rm(temp,{force:true});
      if(attempt<2&&(error.retryable||error.name==='TimeoutError'||error.name==='TypeError')){await new Promise(r=>setTimeout(r,1000*(attempt+1)));continue;}
      return {id:a.id,path:a.path,state:'error',reason:error.httpStatus?`http-${error.httpStatus}`:'transfer-or-format-error',httpStatus:error.httpStatus,detail:error.message.replace(/https?:\/\/\S+/g,'[URL]')};
    }
  }
}
export async function download(m,out,{jobs=4,kind,headersByHost={},timeoutMs=300000}={}){
  validateManifest(m);if(!Number.isInteger(jobs)||jobs<1||jobs>8)throw new Error('jobs must be 1..8');
  const old=await loadReport(out),records=new Map(old.files.map(f=>[f.id,f]));
  let writing=Promise.resolve();
  const save=()=>writing=writing.then(()=>writeJson(path.join(out,'download-report.json'),{version:1,updatedAt:new Date().toISOString(),files:m.assets.map(a=>records.get(a.id)||{id:a.id,path:a.path,state:'pending'})}));
  const queue=m.assets.filter(a=>!kind||a.kind===kind),hostFailures=new Map();let reused=0,transferred=0;
  await Promise.all(Array.from({length:jobs},async()=>{
    for(let a;(a=queue.shift());){
      const file=await safeFile(path.join(out,'files'),a.path),previous=records.get(a.id);
      if(previous?.state==='ok'&&previous.sourceHash===sourceHash(a)&&previous.path===a.path){
        const check=await inspectFile(file,a).catch(()=>null);
        if(check?.sha256===previous.sha256&&check.bytes===previous.bytes){reused++;continue;}
      }
      const host=a.url?new URL(a.url).host:null;
      if(host&&(hostFailures.get(host)||0)>=3){records.set(a.id,{id:a.id,path:a.path,state:'error',reason:'host-paused-after-repeated-failures'});continue;}
      let result;
      try{result=await transfer(a,m,out,headersByHost,timeoutMs);}
      catch(error){result={id:a.id,path:a.path,state:'error',reason:'local-file-error',detail:error.message};}
      records.set(a.id,result);if(result.state==='ok')transferred++;
      if(host)hostFailures.set(host,result.state==='ok'?0:(hostFailures.get(host)||0)+1);
      await save();
    }
  }));
  await save();
  return {transferred,reused,failed:m.assets.filter(a=>(!kind||a.kind===kind)&&records.get(a.id)?.state!=='ok').length};
}
export async function verify(m,out){
  validateManifest(m);const report=await loadReport(out),known=new Map(report.files.map(f=>[f.id,f]));
  const results=[];
  for(const a of m.assets){
    const previous=known.get(a.id);
    try{
      if(!a.local&&(previous?.state!=='ok'||previous.sourceHash!==sourceHash(a)||previous.path!==a.path))throw new Error('No matching successful download');
      const file=await safeFile(path.join(out,'files'),a.path),info=await inspectFile(file,a);
      if(!a.local&&(info.sha256!==previous.sha256||info.bytes!==previous.bytes))throw new Error('Local file changed after download');
      results.push({id:a.id,path:a.path,kind:a.kind||'asset',state:'ok',...info,contentType:a.contentType||previous?.contentType||mimeFor(a.path)});
    }catch{results.push({id:a.id,path:a.path,kind:a.kind||'asset',state:'missing',reason:previous?.httpStatus?`http-${previous.httpStatus}`:'missing-or-unverified'});}
  }
  // Propagate missing dependencies until a fixed point, including transitive ones.
  const byId=new Map(results.map(r=>[r.id,r]));let changed;
  do{changed=false;for(const a of m.assets){const r=byId.get(a.id);if(r.state==='ok'&&a.requires?.some(id=>byId.get(id)?.state!=='ok')){r.state='missing';r.reason='missing-dependency';changed=true;}}}while(changed);
  const source={pageUrl:publicUrl(m.source.pageUrl),provider:m.source.provider||'unknown'};
  for(const key of ['id','author','license'])if(typeof m.source[key]==='string')source[key]=m.source[key];
  const missing=results.filter(r=>r.state!=='ok').map(({id,path,reason})=>({id,path,reason}));
  const files=results.filter(r=>r.state==='ok').map(({state,...r})=>r);
  const index={version:1,source,scope:m.scope||'selected-assets',verifiedAt:new Date().toISOString(),complete:missing.length===0,selected:m.assets.length,bytes:files.reduce((s,f)=>s+f.bytes,0),files,missing,omitted:(m.omitted||[]).map(({id,reason})=>({id,reason}))};
  await writeJson(path.join(out,'asset-index.json'),index);return index;
}
export async function ossPlan(m,out,target,{allowPartial=false}={}){
  const index=await verify(m,out);
  if(!index.complete&&!allowPartial)throw new Error('Incomplete selection; resolve missing assets or explicitly use --allow-partial');
  if(!index.files.length)throw new Error('No verified files to upload');
  if(!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(target.bucket||'')||!/^[a-z][a-z0-9-]{2,30}$/.test(target.region||'')||!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(target.profile||''))throw new Error('Explicit bucket, region and profile required');
  if(!['private','public-read'].includes(target.acl))throw new Error('Explicit object ACL required');
  const prefix=relativeFile(target.prefix),revision=relativeFile(target.revision);
  if(revision.includes('/'))throw new Error('Revision must be one path component');
  const endpoint=`https://oss-${target.region}.aliyuncs.com`;
  let cdn;
  if(target.publicBase){cdn=new URL(target.publicBase);if(cdn.protocol!=='https:'||cdn.pathname!=='/'||cdn.search||cdn.hash||cdn.username||cdn.password)throw new Error('Public base must be an HTTPS origin without a path');}
  const indexFile=path.join(out,'asset-index.json'),indexInfo=await inspectFile(indexFile,{path:'asset-index.json'});
  const files=[...index.files.map(f=>({...f,localPath:path.resolve(out,'files',f.path)})),{id:'asset-index',path:'asset-index.json',...indexInfo,contentType:'application/json',localPath:path.resolve(indexFile)}];
  if(new Set(files.map(f=>f.path.toLowerCase())).size!==files.length)throw new Error('Asset path conflicts with generated asset-index.json');
  const objects=files.map(f=>{
    const key=`${prefix}/${revision}/${f.path}`,destination=`oss://${target.bucket}/${key}`;
    const headers={'Content-Type':f.contentType,'Cache-Control':target.acl==='public-read'?'public,max-age=31536000,immutable':'private,max-age=0','X-Oss-Meta-Sha256':f.sha256};
    if(Object.values(headers).some(v=>/[#\r\n]/.test(v)))throw new Error('Unsafe object metadata');
    const meta=Object.entries(headers).map(([k,v])=>`${k}:${v}`).join('#');
    const publicUrl=cdn?new URL(key.split('/').map(encodeURIComponent).join('/'),cdn.href.replace(/\/?$/,'/')).href:undefined;
    return {...f,key,destination,publicUrl,headers,command:'aliyun',args:['oss','cp',f.localPath,destination,'--profile',target.profile,'-e',endpoint,'--acl',target.acl,'--meta',meta,'--cli-non-interactive','--yes']};
  });
  const plan={version:1,preparedAt:new Date().toISOString(),target:{bucket:target.bucket,region:target.region,prefix,revision,acl:target.acl},complete:index.complete,missing:index.missing,objects};
  await writeJson(path.join(out,'upload-plan.json'),plan);return plan;
}
async function main(){
  const {values:v,positionals:[command]}=parseArgs({allowPositionals:true,options:{out:{type:'string'},har:{type:'string'},source:{type:'string'},hosts:{type:'string'},jobs:{type:'string'},kind:{type:'string'},headers:{type:'string'},target:{type:'string'},'allow-partial':{type:'boolean'},help:{type:'boolean'}}});
  if(v.help||!command){console.log('assets.mjs har-plan --har capture.har --source URL --hosts host,cdn --out JOB\nassets.mjs download --out JOB [--jobs 4] [--kind mesh] [--headers private-headers.json]\nassets.mjs verify --out JOB\nassets.mjs oss-plan --out JOB --target target.json [--allow-partial]');return;}
  if(!v.out)throw new Error('--out is required');
  const out=path.resolve(v.out),manifestFile=path.join(out,'manifest.json');
  if(command==='har-plan'){
    if(!v.har||!v.source||!v.hosts)throw new Error('--har, --source and --hosts are required');
    const m=harManifest(await readJson(v.har),v.source,v.hosts.split(',').map(s=>s.trim()).filter(Boolean));
    if(await fs.stat(manifestFile).catch(()=>null))throw new Error('Manifest exists; use a new job or deliberately merge the refreshed capture');
    await writeJson(manifestFile,m);console.log(`Planned ${m.assets.length} observed assets; URLs kept in private manifest.json`);return;
  }
  const m=validateManifest(await readJson(manifestFile));
  if(command==='download'){
    const result=await download(m,out,{jobs:Number(v.jobs||4),kind:v.kind,headersByHost:v.headers?await readJson(v.headers):{}});
    console.log(result);if(result.failed)process.exitCode=2;
  }else if(command==='verify'){
    const i=await verify(m,out);console.log({verified:i.files.length,selected:i.selected,bytes:i.bytes,missing:i.missing.length,omitted:i.omitted.length});if(!i.complete)process.exitCode=2;
  }else if(command==='oss-plan'){
    if(!v.target)throw new Error('--target is required');const p=await ossPlan(m,out,await readJson(v.target),{allowPartial:v['allow-partial']});
    console.log({objects:p.objects.length,complete:p.complete,target:p.target,uploaded:false});
  }else throw new Error('Unknown command');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(error=>{console.error(error.message.replace(/https?:\/\/\S+/g,'[URL]'));process.exitCode=1;});
