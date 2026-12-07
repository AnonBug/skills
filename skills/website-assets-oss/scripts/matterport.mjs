#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {readJson,writeJson,validateManifest,safeFile,inspectFile,sourceHash,mimeFor} from './assets.mjs';

const hash=data=>createHash('sha256').update(data).digest('hex');
const resolutions={'2k':{folder:'panos',key:'faces'},high:{folder:'panos-medium',key:'mediumFaces'},low:{folder:'panos-low',key:'lowFaces'}};
const canonicalSource=id=>'https://my.matterport.com/show/?m='+encodeURIComponent(id);
const substitute=(template,token,value)=>{
  const expression=new RegExp(`<${token}>|%3C${token}%3E`,'gi');
  if(!expression.test(template))throw new Error(`Missing ${token} placeholder in source template`);
  return template.replace(expression,value);
};
export function parsePrefetch(input){
  if(typeof input==='string'){
    if(input.trimStart().startsWith('{'))input=JSON.parse(input);
    else {
      const literal=input.match(/window\.MP_PREFETCHED_MODELDATA\s*=\s*parseJSON\(("(?:[^"\\]|\\.)*")\)/)?.[1];
      if(!literal)throw new Error('Unrecognized public prefetch format; inspect the current response');
      input=JSON.parse(JSON.parse(literal));
    }
  }
  const model=input?.queries?.GetModelPrefetch?.data?.model||input?.data?.model;
  if(!model?.id||!Array.isArray(model.locations)||!Array.isArray(model.assets?.meshes))throw new Error('No supported model prefetch response');
  return model;
}
function fingerprint(model){
  return hash(JSON.stringify({id:model.id,root:model.rootModelId,locations:model.locations.map(l=>({id:l.id,index:l.index,position:l.position,pano:{position:l.pano?.position,rotation:l.pano?.rotation},neighbors:l.neighbors})),meshes:model.assets.meshes.map(a=>({resolution:a.resolution,filename:a.filename,model:a.model,layer:a.layer}))}));
}
function finitePoint(p,quaternion=false){return p&&['x','y','z',...(quaternion?['w']:[])].every(k=>Number.isFinite(p[k]));}
function remote(id,file,url,kind){
  const u=new URL(url);
  return {id,path:file,url,kind,contentType:mimeFor(file),identity:u.origin+u.pathname,availability:'listed-available'};
}
export function planModel(model,{source=canonicalSource(model.id),author='unknown',selected=['2k','high','low']}={}){
  if(!selected.length||selected.some(r=>!resolutions[r]))throw new Error('Supported resolutions: 2k,high,low');
  const sourceId=new URL(source).searchParams.get('m');if(sourceId&&sourceId!==model.id)throw new Error('Source model ID mismatch');
  const assets=[],omitted=[],stations=[],ids=new Set(),indexes=new Set();
  for(const l of [...model.locations].sort((a,b)=>a.index-b.index)){
    if(!Number.isInteger(l.index)||l.index<0||indexes.has(l.index)||ids.has(l.id)||!finitePoint(l.position)||!finitePoint(l.pano?.position)||!finitePoint(l.pano?.rotation,true)||!Array.isArray(l.neighbors)||l.neighbors.some(n=>typeof n!=='string'))throw new Error('Unsupported or invalid location metadata');
    indexes.add(l.index);ids.add(l.id);
    const station={id:l.id,index:l.index,name:l.pano.label||`机位 ${l.index+1}`,position:l.pano.position,floorPosition:l.position,rotation:l.pano.rotation,neighbors:l.neighbors,room:l.room?.id};
    for(const box of l.pano.skyboxes||[]){
      const key=`pano-${l.index}-${box.resolution}`;
      if(box.status!=='available'){omitted.push({id:key,reason:`source-${box.status||'unavailable'}`});continue;}
      if(!selected.includes(box.resolution)){omitted.push({id:key,reason:'resolution-not-selected'});continue;}
      const {folder,key:field}=resolutions[box.resolution];
      if(station[field])throw new Error('Multiple skyboxes at the same resolution; choose the intended layer');
      station[field]=Array.from({length:6},(_,face)=>{
        const url=substitute(box.urlTemplate,'face',String(face)),ext=path.posix.extname(new URL(url).pathname).toLowerCase();
        if(!['.jpg','.jpeg','.png','.webp'].includes(ext))throw new Error('Unsupported panorama image format');
        const file=`${folder}/${l.index}/face-${face}${ext}`;assets.push(remote(`${key}-${face}`,file,url,'panorama'));return file;
      });
    }
    station.faces ||= station.mediumFaces||station.lowFaces;
    if(!station.faces)throw new Error(`No selected available panorama for location ${l.index}`);
    station.primaryResolution=station.faces===station.mediumFaces?'high':station.faces===station.lowFaces?'low':'2k';
    stations.push(station);
  }
  for(const asset of model.assets.meshes){
    const id=`mesh-${asset.resolution}`;
    if(asset.status!=='available'){omitted.push({id,reason:`source-${asset.status||'unavailable'}`});continue;}
    if(asset.model?.id&&asset.model.id!==model.id)throw new Error('Multiple models require separate inventories');
    if(!asset.url||!new URL(asset.url).pathname.endsWith('.dam'))throw new Error('This adapter supports DAM mesh assets only');
    assets.push(remote(id,`model-${asset.resolution}.dam`,asset.url,'mesh'));
  }
  const manifest={version:1,source:{pageUrl:source,provider:'matterport',id:model.id,author,license:'unknown',sceneFingerprint:fingerprint(model)},capturedAt:new Date().toISOString(),scope:'available-listed-dam-and-selected-panorama-resolutions',selectedResolutions:selected,allowedHosts:[...new Set(assets.map(a=>new URL(a.url).host))],assets,omitted};
  validateManifest(manifest);
  return {manifest,stationData:{source:canonicalSource(model.id),author,totalLocations:stations.length,stations,locations:stations.map(s=>({id:s.id,index:s.index,position:s.position,rotation:s.rotation,neighbors:s.neighbors}))}};
}
function varint(buffer,offset){
  let value=0,shift=0,byte;
  do{if(offset>=buffer.length||shift>49)throw new Error('Invalid DAM varint');byte=buffer[offset++];value+=(byte&127)*2**shift;shift+=7;}while(byte&128);
  return [value,offset];
}
function fields(buffer){
  const result=[];let offset=0;
  while(offset<buffer.length){let tag,length;[tag,offset]=varint(buffer,offset);if((tag&7)!==2)throw new Error('Unsupported DAM wire type');[length,offset]=varint(buffer,offset);if(offset+length>buffer.length)throw new Error('Truncated DAM field');result.push([tag>>>3,buffer.subarray(offset,offset+length)]);offset+=length;}
  return result;
}
function floats(buffer){
  if(!buffer||buffer.length%4)throw new Error('Invalid DAM float buffer');
  const result=Array.from({length:buffer.length/4},(_,i)=>buffer.readFloatLE(i*4));
  if(result.some(n=>!Number.isFinite(n)))throw new Error('Nonfinite DAM coordinate');return result;
}
export function decodeDam(bytes){
  const parts=fields(bytes).map(([,part])=>{
    const f=Object.fromEntries(fields(part));if(!f[1]||!f[2]||!f[3]||!f[4])throw new Error('Incomplete DAM geometry block');
    const attributes=Object.fromEntries(fields(f[1])),packed=fields(f[2])[0]?.[1];if(!packed)throw new Error('Missing DAM indices');
    const positions=floats(attributes[1]),uvs=floats(attributes[2]),indices=[];let offset=0;
    while(offset<packed.length){let value;[value,offset]=varint(packed,offset);indices.push(value);}
    if(!positions.length||positions.length%3||uvs.length%2||positions.length/3!==uvs.length/2||!indices.length||indices.length%3||indices.some(i=>i>=positions.length/3))throw new Error('Invalid DAM topology');
    const texture=f[4].toString();if(!/^[a-zA-Z0-9_-]+_\d+\.(jpg|jpeg|png|webp)$/.test(texture))throw new Error('Unsupported DAM texture filename');
    return {positions,uvs,indices,name:f[3].toString(),texture:`textures/${texture}`};
  });
  if(!parts.length)throw new Error('Empty DAM mesh');
  return {parts,triangles:parts.reduce((n,p)=>n+p.indices.length/3,0),coordinateSystem:'Z-up'};
}
async function putLocal(manifest,out,id,file,data,requires=[]){
  const destination=await safeFile(path.join(out,'files'),file),bytes=Buffer.from(JSON.stringify(data));
  await fs.writeFile(destination,bytes,{mode:0o600});
  const asset={id,path:file,kind:'derived',local:true,sha256:hash(bytes),expectedBytes:bytes.length,contentType:'application/json',requires};
  manifest.assets=manifest.assets.filter(a=>a.id!==id);manifest.assets.push(asset);
}
export async function prepareModel(model,manifest,out){
  validateManifest(manifest);
  if(model.id!==manifest.source.id||fingerprint(model)!==manifest.source.sceneFingerprint)throw new Error('Scene changed; do not mix old geometry and new poses');
  const meshAsset=manifest.assets.find(a=>a.id==='mesh-50k');if(!meshAsset)throw new Error('No available 50K DAM mesh in this scene');
  const report=await readJson(path.join(out,'download-report.json')),record=report.files.find(f=>f.id===meshAsset.id);
  if(record?.state!=='ok'||record.sourceHash!==sourceHash(meshAsset))throw new Error('Download and verify the 50K mesh first');
  const meshFile=await safeFile(path.join(out,'files'),meshAsset.path);
  await inspectFile(meshFile,{...meshAsset,sha256:record.sha256,expectedBytes:record.bytes});
  const mesh=decodeDam(await fs.readFile(meshFile)),textureIds=[];
  const existing=new Map(manifest.assets.map(a=>[a.id,a]));
  for(const quality of ['high','low']){
    const templates=model.assets.textures.filter(t=>t.resolution==='50k'&&t.quality===quality&&t.status==='available');
    if(templates.length!==1)throw new Error(`Expected one available ${quality} 50K texture template; adapt this scene explicitly`);
    const template=templates[0];
    for(const file of new Set(mesh.parts.map(p=>p.texture))){
      const number=file.match(/_(\d+)\.[^.]+$/)[1],id=`texture-${quality}-${number}`;
      const local=quality==='high'?file:file.replace('textures/','textures-low/');
      existing.set(id,remote(id,local,substitute(template.urlTemplate,'texture',number),'texture'));textureIds.push(id);
    }
  }
  manifest.assets=[...existing.values()];manifest.allowedHosts=[...new Set(manifest.assets.filter(a=>a.url).map(a=>new URL(a.url).host))];
  await putLocal(manifest,out,'mesh-derived','mesh.json',mesh,[meshAsset.id,...textureIds]);
  validateManifest(manifest);await writeJson(path.join(out,'manifest.json'),manifest);
  return {parts:mesh.parts.length,triangles:mesh.triangles,textures:textureIds.length};
}
async function main(){
  const {values:v,positionals:[command]}=parseArgs({allowPositionals:true,options:{prefetch:{type:'string'},out:{type:'string'},source:{type:'string'},author:{type:'string'},resolutions:{type:'string'},refresh:{type:'boolean'},help:{type:'boolean'}}});
  if(v.help||!command){console.log('matterport.mjs plan --prefetch public-response.json|show.html --out JOB [--source URL] [--author NAME] [--resolutions 2k,high,low] [--refresh]\nmatterport.mjs prepare --prefetch public-response.json|show.html --out JOB');return;}
  if(!v.out||!v.prefetch)throw new Error('--out and --prefetch are required');
  if((await fs.stat(v.prefetch)).size>128*1024*1024)throw new Error('Prefetch input is unexpectedly large');
  const model=parsePrefetch(await fs.readFile(v.prefetch,'utf8')),out=path.resolve(v.out),manifestFile=path.join(out,'manifest.json');
  if(command==='plan'){
    const {manifest,stationData}=planModel(model,{source:v.source,author:v.author,selected:v.resolutions?.split(',')});
    const old=await readJson(manifestFile).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(old){
      if(!v.refresh)throw new Error('Manifest exists; use --refresh only for the same scene');
      if(old.source?.sceneFingerprint!==manifest.source.sceneFingerprint||JSON.stringify(old.selectedResolutions)!==JSON.stringify(manifest.selectedResolutions))throw new Error('Scene or selection changed; start a separate job');
      if(!v.author){manifest.source.author=old.source.author||'unknown';stationData.author=manifest.source.author;}
      if(old.source.license)manifest.source.license=old.source.license;
      const merged=new Map(old.assets.map(a=>[a.id,a]));for(const a of manifest.assets)merged.set(a.id,a);manifest.assets=[...merged.values()];
      manifest.allowedHosts=[...new Set(manifest.assets.filter(a=>a.url).map(a=>new URL(a.url).host))];
    }
    await putLocal(manifest,out,'stations-derived','stations.json',stationData,manifest.assets.filter(a=>a.kind==='panorama').map(a=>a.id));
    validateManifest(manifest);await writeJson(manifestFile,manifest);
    console.log({locations:stationData.stations.length,selectedAssets:manifest.assets.length,omitted:manifest.omitted.length});
  }else if(command==='prepare')console.log(await prepareModel(model,await readJson(manifestFile),out));
  else throw new Error('Unknown command');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(error=>{console.error(error.message.replace(/https?:\/\/\S+/g,'[URL]'));process.exitCode=1;});
