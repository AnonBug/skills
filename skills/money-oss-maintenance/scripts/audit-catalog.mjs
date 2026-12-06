import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const ENTRY='https://assets.halfbvg.com/currency-atlas/catalog.json';
const SITE='https://money.halfbvg.com',sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const imageName=/^[a-z0-9-]+\.webp$/;
export function resourceURL(value,base=ENTRY){
  assert.ok(typeof value==='string'&&value,'Empty resource URL');
  const url=new URL(value,base);assert.equal(url.protocol,'https:','Resources must use HTTPS');
  assert.ok(!url.username&&!url.password,'Resource URL must not contain credentials');
  assert.ok(![...url.searchParams.keys()].some(k=>/^(ossaccesskeyid|signature|security-token|x-oss-signature|x-oss-security-token|x-oss-credential)$/i.test(k)),'Resource URL must not contain temporary credentials');
  if(url.hostname==='assets.halfbvg.com')assert.ok(url.pathname.startsWith('/currency-atlas/'),'Resource crosses out of currency-atlas');
  return url.href;
}
export function validateEntry(entry,base=ENTRY){
  assert.equal(entry.schema,1,'Expected the public catalog schema, not world/current.json');
  assert.ok(typeof entry.revision==='string'&&entry.revision,'Missing revision');
  for(const field of ['countries','files','routes','circulation','media'])assert.ok(object(entry[field]),'Missing '+field);
  const codes=Object.keys(entry.countries);assert.ok(codes.length>0&&codes.length<=500,'Invalid country count');
  for(const code of codes){assert.match(code,/^[a-z]{2}$/);assert.ok(entry.countries[code]?.name,'Missing country name');resourceURL(entry.files[code],base)}
  assert.deepEqual(Object.keys(entry.files).sort(),[...codes].sort(),'countries/files differ');
  for(const code of Object.values(entry.routes))assert.ok(entry.countries[code],'Route refers to unknown country');
  for(const folder of ['original','preview','medium']){
    const template=entry.media[folder];resourceURL(template?.replace('{name}','sample.webp'),base);
    assert.ok(template.includes('{name}')||template.endsWith('/'),'Invalid '+folder+' template');
  }
  if(entry.counts){assert.equal(entry.counts.countries,codes.length);assert.equal(entry.counts.tables,Object.keys(entry.routes).length);assert.ok(Number.isInteger(entry.counts.items)&&entry.counts.items>0)}
}
function addImages(target,names,label){
  assert.ok(Array.isArray(names)&&names.length,label+' has no images');
  for(const name of names){assert.match(name,imageName,label+' has invalid image filename');target.add(name)}
}
function crop(rect,size,blank,label){
  if(rect===null){assert.ok(blank,label+' unexpectedly has no reverse');return}
  assert.ok(Array.isArray(rect)&&rect.length===4&&rect.every(Number.isFinite),label+' invalid crop');
  const [x,y,w,h]=rect;assert.ok(x>=0&&y>=0&&w>0&&h>0&&x+w<=size[0]+1&&y+h<=size[1]+1,label+' crop outside sheet');
}
export function validateCountry(entry,code,pack){
  assert.equal(pack.code,code);assert.ok(pack.meta?.sections&&Array.isArray(pack.items)&&pack.items.length,'Invalid country package');
  assert.equal(pack.meta.name,entry.countries[code].name,'Country name disagrees with entry');
  for(const field of ['tables','coins','measurements'])assert.ok(object(pack[field]),'Missing '+field);
  const ids=new Map(),originals=new Set(),previews=new Set();let stories=0;
  for(const item of pack.items){
    assert.equal(item.c,code);assert.match(item.id,new RegExp('^'+code+'-[a-z0-9-]+$'));assert.ok(!ids.has(item.id),'Duplicate item '+item.id);ids.set(item.id,item);
    assert.ok(pack.meta.sections[item.s]&&Array.isArray(item.versions)&&item.versions.length,'Missing section/version for '+item.id);
    for(const version of item.versions){
      assert.ok(['pair','combined','blank'].includes(version.mode),'Unknown face mode');
      addImages(originals,version.images,item.id);assert.equal(version.images.length,version.mode==='pair'?2:1,'Image count disagrees with mode');
      if(version.specimen){addImages(originals,version.specimen.images,item.id+' specimen');assert.equal(version.specimen.images.length,version.images.length)}
      if(version.stories){assert.ok(Array.isArray(version.stories));for(const story of version.stories){assert.ok(typeof story?.text==='string'&&story.text.trim(),'Empty story text for '+item.id);stories++}}
    }
  }
  for(const [id,versions]of Object.entries(entry.circulation)){
    if(!id.startsWith(code+'-'))continue;
    const item=ids.get(id);assert.ok(item,'Unknown circulation item '+id);
    for(const [vi,value]of Object.entries(versions)){
      if(value===null)continue;
      assert.ok(item.versions[vi],'Invalid circulation version '+id+'/'+vi);addImages(originals,value.images,id+' circulation');
      assert.equal(value.images.length,item.versions[vi].mode==='pair'?2:1);
    }
  }
  for(const [key,table]of Object.entries(pack.tables)){
    assert.equal(table.c,code);assert.equal(entry.routes[key],code,'Missing or wrong route '+key);
    assert.ok(pack.meta.sections[table.section]&&Array.isArray(table.items)&&table.items.length,'Invalid table '+key);
    assert.ok(Array.isArray(table.size)&&table.size.length===2&&table.size.every(n=>Number.isFinite(n)&&n>0),'Invalid sheet size');
    assert.ok(Array.isArray(table.layout)&&table.layout.length===2&&table.layout.every(n=>Number.isInteger(n)&&n>0),'Invalid layout');
    addImages(previews,table.sheets.filter(Boolean),key+' sheets');
    for(const name of [table.cover,table.circulationCover].filter(Boolean))addImages(previews,[name],key+' cover');
    if(table.circulationSheets)addImages(previews,table.circulationSheets.filter(Boolean),key+' circulation sheets');
    for(const [id,vi,rects]of table.items){
      const item=ids.get(id),version=item?.versions[vi];assert.ok(version,'Unknown table item/version '+key+'/'+id+'/'+vi);
      assert.ok(Array.isArray(rects)&&rects.length===2,'Missing face crops');
      rects.forEach((r,side)=>crop(r,table.size,side===1&&version.mode==='blank',key+'/'+id));
      if(table.circulationSheets){const frames=table.circulationFrames?.[id];assert.ok(Array.isArray(frames)&&frames.length===2,'Missing circulation crop');frames.forEach((r,side)=>crop(r,table.size,side===1&&version.mode==='blank',key+'/'+id+' circulation'))}
      item.versions.forEach((v,index)=>{
        if(index===vi||table.year&&!v.label.includes(table.year))return;
        const names=new Set(v.images);
        if(key==='cn4')for(const n of [...(v.specimen?.images||[]),...(entry.circulation[id]?.[index]?.images||[])])names.add(n);
        for(const name of names)previews.add('desk-'+name);
      });
    }
  }
  for(const [key,c]of Object.entries(entry.routes))if(c===code)assert.ok(Object.hasOwn(pack.tables,key),'Stale route '+key);
  return {items:pack.items.length,tables:Object.keys(pack.tables).length,stories,originals,previews};
}
async function mapLimit(values,fn){
  let cursor=0;const result=[];
  await Promise.all(Array.from({length:Math.min(4,values.length)},async()=>{while(cursor<values.length){const i=cursor++;result[i]=await fn(values[i])}}));return result;
}
export async function audit({entryURL=ENTRY,entryBytes,country='cn',all=false,media=false,sourcePointer,fetchImpl=fetch}={}){
  resourceURL(entryURL);
  async function read(url,{json=false,current=false,head=false}={}){
    const response=await fetchImpl(url,{method:head?'HEAD':'GET',headers:{Origin:SITE,Referer:SITE+'/'},cache:'no-store',signal:AbortSignal.timeout(20000),redirect:'error'});
    assert.equal(response.status,200,'Unavailable: '+url);
    if(json){assert.ok([SITE,'*'].includes(response.headers.get('access-control-allow-origin')),'JSON CORS disallows website: '+url);assert.match(response.headers.get('content-type')||'',/application\/json/i,'JSON Content-Type: '+url)}
    if(current)assert.match(response.headers.get('cache-control')||'',/no-store/i,'Entry must use no-store');
    if(head){assert.match(response.headers.get('content-type')||'',/^image\//i,'Image Content-Type: '+url);return}
    const bytes=Buffer.from(await response.arrayBuffer());assert.ok(bytes.length<8*1024*1024,'JSON exceeds 8 MiB');return bytes;
  }
  const before=entryBytes?Buffer.from(entryBytes):await read(entryURL,{json:true,current:true}),entry=JSON.parse(before);validateEntry(entry,entryURL);
  const codes=all?Object.keys(entry.countries):[country];assert.ok(codes.every(c=>entry.countries[c]),'Unknown requested country');
  const summaries=await mapLimit(codes,async code=>{
    const url=resourceURL(entry.files[code],entryURL),bytes=await read(url,{json:true}),hash=new URL(url).pathname.match(/-([a-f0-9]{14})\.json$/);
    if(hash)assert.equal(sha(bytes).slice(0,14),hash[1],'Country checksum mismatch: '+code);
    const data=validateCountry(entry,code,JSON.parse(bytes));return {code,url,...data};
  });
  const originals=new Set(),previews=new Set();let items=0,tables=0,stories=0;
  for(const s of summaries){items+=s.items;tables+=s.tables;stories+=s.stories;s.originals.forEach(n=>originals.add(n));s.previews.forEach(n=>previews.add(n))}
  if(all&&entry.counts)assert.deepEqual(entry.counts,{countries:codes.length,items,tables},'Global counts disagree');
  let imageProbes=0;
  if(media){
    const sample=set=>[...new Set([[...set][0],[...set][1],[...set].at(-1)].filter(Boolean))];
    const probes=[...sample(originals).flatMap(n=>[['original',n],['medium',n]]),...sample(previews).map(n=>['preview',n])];
    await mapLimit(probes,async([folder,name])=>{const template=entry.media[folder];await read(resourceURL(template.includes('{name}')?template.replace('{name}',encodeURIComponent(name)):template+encodeURIComponent(name),entryURL),{head:true})});imageProbes=probes.length;
  }
  if(!entryBytes){const after=await read(entryURL,{json:true,current:true});assert.equal(sha(after),sha(before),'Entry changed during audit; read a new baseline')}
  const result={entry:entryURL,candidate:Boolean(entryBytes),revision:entry.revision,entrySha256:sha(before),declaredCounts:entry.counts,audited:{countries:codes.length,items,tables,stories,originals:originals.size,previews:previews.size,imageProbes},countryFiles:summaries.map(s=>({code:s.code,url:s.url,items:s.items,tables:s.tables}))};
  if(sourcePointer){assert.ok(typeof sourcePointer.revision==='string','Source pointer has no revision');result.sourcePointer={revision:sourcePointer.revision,sameRevision:sourcePointer.revision===entry.revision,note:'Source pointer is not the website entry; compare actual files before deciding to publish.'}}
  return result;
}
async function main(args){
  if(args.includes('--help')){console.log('Read-only audit: node audit-catalog.mjs [--country cn | --all] [--media] [--entry URL] [--entry-file FILE] [--source-pointer FILE]');return}
  const options={};
  for(let i=0;i<args.length;i++){
    const flag=args[i];if(flag==='--all'||flag==='--media'){options[flag.slice(2)]=true;continue}
    assert.ok(['--country','--entry','--entry-file','--source-pointer'].includes(flag),'Unknown option: '+flag);
    const value=args[++i];assert.ok(value&&!value.startsWith('--'),'Missing value for '+flag);
    if(flag==='--country')options.country=value;
    if(flag==='--entry')options.entryURL=value;
    if(flag==='--entry-file')options.entryBytes=await readFile(value);
    if(flag==='--source-pointer')options.sourcePointer=JSON.parse(await readFile(value,'utf8'));
  }
  assert.ok(!(options.all&&options.country),'Choose --all or --country');console.log(JSON.stringify(await audit(options),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main(process.argv.slice(2)).catch(error=>{console.error('Audit failed: '+error.message);process.exitCode=1});
