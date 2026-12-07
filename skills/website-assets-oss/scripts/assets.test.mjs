import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {download,harManifest,inspectFile,ossPlan,readJson,relativeFile,safeFile,sourceHash,validateManifest,verify,writeJson} from './assets.mjs';
import {decodeDam,parsePrefetch,planModel,prepareModel} from './matterport.mjs';

const run=promisify(execFile),adapter=fileURLToPath(new URL('./matterport.mjs',import.meta.url));
const sha=value=>createHash('sha256').update(value).digest('hex');
// Deliberately minimal framing: these tests exercise transfer validation, not image decoding.
const jpeg=Buffer.from([255,216,1,2,255,217]);
async function workspace(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'website-assets-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;}
async function server(t,handler){
  const s=http.createServer(handler);await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{s.close(resolve);s.closeAllConnections();}));
  return `http://127.0.0.1:${s.address().port}`;
}
function manifest(base,assets){return {version:1,source:{pageUrl:'https://example.org/scene?token=TEST_SECRET',provider:'fixture'},allowedHosts:[new URL(base).host],scope:'fixture-selected',assets,omitted:[]};}
function asset(base,id='photo',file='images/photo.jpg',url='/photo.jpg?token=TEST_SECRET'){return {id,path:file,kind:'image',url:base+url,contentType:'image/jpeg'};}
const target={bucket:'fixture-assets',region:'cn-shanghai',profile:'fixture',prefix:'temple-atlas/sources/测试',revision:'r1',acl:'public-read',publicBase:'https://assets.example.org'};
async function local(m,out,id,file,requires=[]){
  const bytes=Buffer.from('{"fixture":true}');await fs.writeFile(await safeFile(path.join(out,'files'),file),bytes);
  m.assets.push({id,path:file,kind:'derived',local:true,sha256:sha(bytes),expectedBytes:bytes.length,requires});
}

test('HAR capture filters exact hosts and methods, deduplicates, and uses the full 206 size',()=>{
  const entry=(url,status=200,method='GET')=>({request:{url,method,headers:[{name:'Cookie',value:'PRIVATE_COOKIE'}]},response:{status,content:{size:6,text:'PRIVATE_BODY'},headers:[]}});
  const partial=entry('https://cdn.example.org/clip.mp4?token=TEST_SECRET',206);
  partial.response.headers=[{name:'Content-Range',value:'bytes 0-5/12345'}];
  const normal=entry('https://cdn.example.org/face.jpg');
  const m=harManifest({log:{entries:[normal,normal,partial,entry('https://other.example.org/no.jpg'),entry('https://cdn.example.org/no.jpg',403),entry('https://cdn.example.org/post.jpg',200,'POST'),entry('https://cdn.example.org/app.js')]}},'https://example.org/view',['cdn.example.org']);
  assert.equal(m.assets.length,2);assert.equal(m.assets[1].expectedBytes,12345);
  assert.equal(m.assets[0].expectedBytes,6);assert.match(m.assets[1].url,/TEST_SECRET/);
  assert.doesNotMatch(JSON.stringify(m),/PRIVATE_COOKIE|PRIVATE_BODY/);
  assert.throws(()=>harManifest({log:{entries:[normal]}},'https://example.org',[]),/hosts/);
});

test('download resumes by verified hash and repairs a modified cached file',async t=>{
  const out=await workspace(t);let requests=0;
  const base=await server(t,(_req,res)=>{requests++;res.writeHead(200,{'Content-Type':'image/jpeg'});res.end(jpeg);});
  const m=manifest(base,[asset(base)]);
  assert.deepEqual(await download(m,out),{transferred:1,reused:0,failed:0});
  assert.deepEqual(await download(m,out),{transferred:0,reused:1,failed:0});assert.equal(requests,1);
  await fs.writeFile(path.join(out,'files/images/photo.jpg'),Buffer.from([255,216,3,4,255,217]));
  assert.equal((await verify(m,out)).missing.length,1);
  assert.equal((await download(m,out)).transferred,1);assert.equal(requests,2);
  const index=await verify(m,out);assert.equal(index.complete,true);assert.equal(index.files[0].sha256,sha(jpeg));
  assert.doesNotMatch(JSON.stringify(index),/TEST_SECRET|127\.0\.0\.1|localPath|sourceHash/);
});

test('403 is not retried and repeated host failures pause the remaining requests',async t=>{
  const out=await workspace(t);let requests=0;
  const base=await server(t,(_req,res)=>{requests++;res.writeHead(403);res.end('denied');});
  const m=manifest(base,Array.from({length:6},(_,i)=>asset(base,`p${i}`,`p${i}.jpg`,`/${i}.jpg`)));
  assert.equal((await download(m,out,{jobs:1})).failed,6);assert.equal(requests,3);
  const report=await readJson(path.join(out,'download-report.json'));
  assert.equal(report.files[0].httpStatus,403);assert.equal(report.files[5].reason,'host-paused-after-repeated-failures');
  assert.equal((await verify(m,out)).complete,false);assert.deepEqual(await fs.readdir(path.join(out,'files')),[]);
});

test('HTML masquerading as a model and incomplete media never become final files',async t=>{
  const out=await workspace(t);
  const base=await server(t,(req,res)=>{
    res.writeHead(200,{'Content-Type':'application/octet-stream'});
    res.end(req.url==='/fake.dam'?'<!doctype html><html>error</html>':Buffer.from([255,216,1]));
  });
  const m=manifest(base,[{id:'mesh',path:'fake.dam',url:base+'/fake.dam'},asset(base,'image','incomplete.jpg','/bad.jpg')]);
  assert.equal((await download(m,out,{jobs:1})).failed,2);
  assert.deepEqual(await fs.readdir(path.join(out,'files')),[]);
  const report=await readJson(path.join(out,'download-report.json'));
  assert.match(report.files[0].detail,/error body/);assert.match(report.files[1].detail,/JPEG/);
});

test('temporary HTTP errors retry within the bound',async t=>{
  const out=await workspace(t);let requests=0;
  const base=await server(t,(_req,res)=>{requests++;res.writeHead(requests===1?503:200);res.end(requests===1?'temporary':jpeg);});
  assert.equal((await download(manifest(base,[asset(base)]),out)).failed,0);assert.equal(requests,2);
});

test('redirects enforce exact hosts and do not forward another host’s authorization',async t=>{
  const out=await workspace(t);let reached=0,received;
  const destination=await server(t,(req,res)=>{reached++;received=req.headers.authorization;res.end(jpeg);});
  const origin=await server(t,(_req,res)=>{res.writeHead(302,{Location:destination+'/photo.jpg'});res.end();});
  const m=manifest(origin,[asset(origin)]),headersByHost={[new URL(origin).host]:{Authorization:'PRIVATE_AUTH'}};
  assert.equal((await download(m,out,{headersByHost})).failed,1);assert.equal(reached,0);
  m.allowedHosts.push(new URL(destination).host);
  assert.equal((await download(m,out,{headersByHost})).failed,0);assert.equal(reached,1);assert.equal(received,undefined);
});

test('paths reject traversal, collisions and symlinks; GLB headers must match length',async t=>{
  for(const unsafe of ['../escape','/absolute','C:/file','a\\b','a/../b','.env','a//b'])assert.throws(()=>relativeFile(unsafe));
  const m=manifest('https://example.org',[asset('https://example.org','a','Photo.jpg'),asset('https://example.org','b','photo.jpg')]);
  assert.throws(()=>validateManifest(m),/Duplicate/);
  const out=await workspace(t),outside=await fs.mkdtemp(path.join(os.tmpdir(),'outside-assets-test-'));
  t.after(()=>fs.rm(outside,{recursive:true,force:true}));await fs.mkdir(path.join(out,'files'));await fs.symlink(outside,path.join(out,'files','linked'));
  await assert.rejects(safeFile(path.join(out,'files'),'linked/escape.bin'),/Symlink/);assert.deepEqual(await fs.readdir(outside),[]);
  const glb=Buffer.alloc(12);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(100,8);
  const file=path.join(out,'broken.glb');await fs.writeFile(file,glb);
  await assert.rejects(inspectFile(file,{path:'broken.glb'}),/GLB/);
});

test('missing dependencies propagate and partial OSS plans contain only verified files',async t=>{
  const out=await workspace(t);
  const base=await server(t,(req,res)=>{res.writeHead(req.url==='/ok.jpg'?200:403);res.end(req.url==='/ok.jpg'?jpeg:'no');});
  const m=manifest(base,[asset(base,'ok','good.jpg','/ok.jpg'),asset(base,'missing','missing.jpg','/missing.jpg')]);
  await local(m,out,'dependent','dependent.json',['missing']);await local(m,out,'transitive','transitive.json',['dependent']);
  await download(m,out,{jobs:1});const index=await verify(m,out);
  assert.deepEqual(index.files.map(f=>f.id),['ok']);assert.equal(index.missing.find(f=>f.id==='transitive').reason,'missing-dependency');
  await assert.rejects(ossPlan(m,out,target),/Incomplete/);
  const plan=await ossPlan(m,out,target,{allowPartial:true});
  assert.equal(plan.objects.length,2);assert.equal(plan.objects.at(-1).path,'asset-index.json');assert.equal(plan.complete,false);
  assert.equal(plan.objects[0].publicUrl,'https://assets.example.org/temple-atlas/sources/%E6%B5%8B%E8%AF%95/r1/good.jpg');
  const object=plan.objects[0];assert.deepEqual(object.args.slice(0,4),['oss','cp',object.localPath,object.destination]);
  assert.match(object.args[object.args.indexOf('--meta')+1],/Content-Type:image\/jpeg#Cache-Control:public,max-age=31536000,immutable#X-Oss-Meta-Sha256:/);
  await assert.rejects(ossPlan(m,out,{...target,prefix:'../bad'},{allowPartial:true}),/Invalid relative/);
  await assert.rejects(ossPlan(m,out,{...target,publicBase:'https://assets.example.org/subpath/'},{allowPartial:true}),/HTTPS origin/);
});

function varint(value){const b=[];do{b.push((value&127)|(value>=128?128:0));value=Math.floor(value/128);}while(value);return Buffer.from(b);}
function field(number,bytes){return Buffer.concat([varint(number*8+2),varint(bytes.length),bytes]);}
function floats(values){const b=Buffer.alloc(values.length*4);values.forEach((v,i)=>b.writeFloatLE(v,i*4));return b;}
function dam(indices=[0,1,2]){
  const attributes=Buffer.concat([field(1,floats([0,0,0,1,0,0,0,1,0])),field(2,floats([0,0,1,0,0,1]))]);
  return field(1,Buffer.concat([field(1,attributes),field(2,field(1,Buffer.concat(indices.map(varint)))),field(3,Buffer.from('fixture')),field(4,Buffer.from('atlas_0.jpg'))]));
}
function model(base='https://cdn.example.org',token='TOKEN_A'){
  const signed=file=>`${base}/${file}?token=${token}`;
  return {id:'fixture-model',locations:[{id:'station-id',index:114,position:{x:0,y:0,z:0},neighbors:[],pano:{position:{x:0,y:0,z:1.6},rotation:{x:0,y:0,z:0,w:1},skyboxes:[...['2k','high','low'].map(resolution=>({resolution,status:'available',urlTemplate:signed(`${resolution}/face-<face>.jpg`)})),{resolution:'4k',status:'locked'}]}}],assets:{meshes:['50k','500k'].map(resolution=>({resolution,status:'available',url:signed(`model-${resolution}.dam`),filename:`model-${resolution}.dam`})),textures:['high','low'].map(quality=>({resolution:'50k',quality,status:'available',urlTemplate:signed(`textures-${quality}/atlas_<texture>.jpg`)}))}};
}

test('Matterport parses JSON literals without executing scripts and inventories selected layers',()=>{
  const scene=model(),payload={data:{model:scene}},json=JSON.stringify(payload);
  assert.equal(parsePrefetch(json).id,scene.id);
  const html=`<script>throw new Error('must not execute');window.MP_PREFETCHED_MODELDATA = parseJSON(${JSON.stringify(json)});</script>`;
  assert.equal(parsePrefetch(html).id,scene.id);assert.throws(()=>parsePrefetch('<script>arbitrary()</script>'),/Unrecognized/);
  const {manifest:m,stationData}=planModel(scene,{selected:['low']});
  assert.equal(m.assets.length,8);assert.equal(m.omitted.length,3);assert.equal(stationData.stations[0].primaryResolution,'low');
  assert.deepEqual(stationData.stations[0].faces,Array.from({length:6},(_,face)=>`panos-low/114/face-${face}.jpg`));
  assert.equal(m.source.author,'unknown');assert.equal(m.source.license,'unknown');
  const refreshed=planModel(model(undefined,'TOKEN_B'),{selected:['low']}).manifest;
  assert.equal(sourceHash(m.assets[0]),sourceHash(refreshed.assets[0]));assert.notEqual(m.assets[0].url,refreshed.assets[0].url);
  assert.equal(m.source.sceneFingerprint,refreshed.source.sceneFingerprint);
  assert.throws(()=>planModel(scene,{source:'https://my.matterport.com/show/?m=wrong'}),/mismatch/);
});

test('DAM decoder validates geometry and rejects truncation or out-of-range topology',()=>{
  const mesh=decodeDam(dam());assert.equal(mesh.triangles,1);assert.equal(mesh.parts[0].positions.length,9);
  assert.equal(mesh.parts[0].texture,'textures/atlas_0.jpg');assert.equal(mesh.coordinateSystem,'Z-up');
  assert.throws(()=>decodeDam(dam().subarray(0,-1)),/Truncated/);
  assert.throws(()=>decodeDam(dam([0,1,9])),/topology/);
});

test('Matterport CLI and local HTTP run from plan through textures, verification and URL refresh',async t=>{
  const out=await workspace(t);let requests=0;
  const base=await server(t,(req,res)=>{
    requests++;if(req.url.startsWith('/model-500k.dam')){res.writeHead(403);res.end('unavailable');return;}
    res.end(req.url.startsWith('/model-50k.dam')?dam():jpeg);
  });
  const scene=model(base),prefetch=path.join(out,'prefetch.json'),job=path.join(out,'job');await writeJson(prefetch,{data:{model:scene}});
  await run(process.execPath,[adapter,'plan','--prefetch',prefetch,'--out',job,'--author','Fixture author','--resolutions','low']);
  let m=await readJson(path.join(job,'manifest.json'));
  assert.equal((await download(m,job,{kind:'mesh',jobs:1})).failed,1);
  const prepared=await prepareModel(scene,m,job);assert.deepEqual(prepared,{parts:1,triangles:1,textures:2});
  m=await readJson(path.join(job,'manifest.json'));assert.equal(m.assets.length,12);
  assert.equal((await download(m,job,{jobs:2})).failed,1);
  const index=await verify(m,job);assert.equal(index.files.length,11);assert.deepEqual(index.missing.map(f=>f.id),['mesh-500k']);
  const plan=await ossPlan(m,job,target,{allowPartial:true});assert.equal(plan.objects.length,12);
  assert.doesNotMatch(JSON.stringify(index),/TOKEN_A|127\.0\.0\.1/);
  const refreshed=model(base,'TOKEN_B');await writeJson(prefetch,{data:{model:refreshed}});
  await run(process.execPath,[adapter,'plan','--prefetch',prefetch,'--out',job,'--resolutions','low','--refresh']);
  m=await readJson(path.join(job,'manifest.json'));assert.equal(m.source.author,'Fixture author');
  await prepareModel(refreshed,m,job);m=await readJson(path.join(job,'manifest.json'));
  const before=requests,result=await download(m,job,{jobs:1});assert.equal(result.reused,11);assert.equal(requests-before,1);
  const changed=structuredClone(refreshed);changed.locations[0].pano.position.x=100;
  await assert.rejects(prepareModel(changed,m,job),/Scene changed/);
  await writeJson(prefetch,{data:{model:changed}});
  await assert.rejects(run(process.execPath,[adapter,'plan','--prefetch',prefetch,'--out',job,'--resolutions','low','--refresh']),/Scene or selection changed/);
});
