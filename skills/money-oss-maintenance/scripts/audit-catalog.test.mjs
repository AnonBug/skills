import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {ENTRY,audit,resourceURL,validateEntry,validateCountry} from './audit-catalog.mjs';

function fixture(){
  const countries={cn:{name:'中国',region:'亚洲'},ve:{name:'委内瑞拉',region:'美洲'}},entry={schema:1,revision:'new-entry',countries,files:{},routes:{cn4:'cn',ve1:'ve'},circulation:{},media:{original:'published/old-media/original/',preview:'published/old-media/preview/',medium:'published/old-media/original/{name}?x-oss-process=image/resize,m_lfit,w_384,h_384,limit_1/quality,q_82/format,webp'},counts:{countries:2,items:2,tables:2}},packs={},bytes={};
  for(const [code,meta]of Object.entries(countries)){
    const id=code+'-001',images=[code+'-front.webp',code+'-back.webp'],key=code==='cn'?'cn4':'ve1';
    const pack={code,meta:{...meta,sections:[['series','说明']]},items:[{id,c:code,s:0,kind:'纸币',versions:[{label:'第一版',mode:'pair',images,specimen:{images:[code+'-spec-front.webp',code+'-spec-back.webp']},stories:[{id:'story',text:'有来源的故事'}]},{label:'第二版',mode:'pair',images:[code+'-v2-front.webp',code+'-v2-back.webp']}]}],tables:{[key]:{c:code,section:0,items:[[id,0,[[0,0,20,10],[0,0,20,10]]]],layout:[1,1],size:[20,10],sheets:[code+'-sheet-front.webp',code+'-sheet-back.webp']}},coins:{},measurements:{}};
    if(code==='cn'){entry.circulation[id]=[{images}];pack.tables.cn4.circulationSheets=['cn-circ-front.webp','cn-circ-back.webp'];pack.tables.cn4.circulationFrames={[id]:[[0,0,20,10],[0,0,20,10]]}}
    packs[code]=pack;bytes[code]=Buffer.from(JSON.stringify(pack)+'\n');const hash=createHash('sha256').update(bytes[code]).digest('hex').slice(0,14);entry.files[code]='published/old-country/catalog/countries/'+code+'-'+hash+'.json';
  }
  const requests=[];let entryReads=0;
  const fetchImpl=async(url,options)=>{
    requests.push({url,...options});const headers={'content-type':'application/json','access-control-allow-origin':'https://money.halfbvg.com','cache-control':'no-store'};
    if(url===ENTRY){entryReads++;return new Response(JSON.stringify(entry),{headers})}
    if(options.method==='HEAD')return new Response(null,{headers:{'content-type':'image/webp'}});
    const code=Object.keys(entry.files).find(c=>resourceURL(entry.files[c])===url);assert.ok(code,'Unexpected URL '+url);return new Response(bytes[code],{headers});
  };
  return {entry,packs,bytes,requests,fetchImpl,get entryReads(){return entryReads}};
}

test('full audit accepts reused asset revisions, preserves both countries and issues only GET/HEAD',async()=>{
  const f=fixture(),result=await audit({all:true,media:true,fetchImpl:f.fetchImpl,sourcePointer:{revision:'source-only'}});
  assert.deepEqual(result.declaredCounts,{countries:2,items:2,tables:2});assert.equal(result.audited.countries,2);assert.equal(result.sourcePointer.sameRevision,false);assert.ok(result.audited.imageProbes>0);
  assert.ok(f.requests.every(r=>['GET','HEAD'].includes(r.method)));assert.ok(f.requests.some(r=>r.url.includes('old-media/original/')&&r.url.includes('x-oss-process=')));assert.equal(f.entryReads,2);
  const resources=validateCountry(f.entry,'cn',f.packs.cn);assert.ok(resources.originals.has('cn-spec-back.webp'));assert.ok(resources.previews.has('desk-cn-v2-back.webp'));assert.ok(resources.previews.has('cn-circ-back.webp'));
});
test('candidate entry resolves relative URLs against public entry and never replaces it',async()=>{
  const f=fixture(),result=await audit({entryBytes:JSON.stringify(f.entry),country:'cn',fetchImpl:f.fetchImpl});assert.equal(result.candidate,true);assert.equal(result.audited.countries,1);assert.equal(result.declaredCounts.countries,2);assert.equal(f.entryReads,0);assert.ok(f.requests.every(r=>r.url.includes('/countries/cn-')));
});
test('a source world pointer cannot replace the website schema',()=>{assert.throws(()=>validateEntry({revision:'new',index:'new/index.json',coverage:'new/coverage.json'}),/public catalog schema/)});
test('changed JSON bytes under an old hash filename fail',async()=>{const f=fixture();f.bytes.cn=Buffer.from(JSON.stringify({...f.packs.cn,newField:true}));await assert.rejects(audit({fetchImpl:f.fetchImpl}),/checksum mismatch/)});
test('broken routes, version indexes, crops and circulation indexes fail before publication',()=>{
  for(const mutate of [
    f=>delete f.entry.routes.cn4,
    f=>f.packs.cn.tables.cn4.items[0][1]=8,
    f=>f.packs.cn.tables.cn4.items[0][2][0]=[19,0,20,10],
    f=>f.entry.circulation['cn-001'][8]={images:['wrong.webp']},
    f=>delete f.packs.cn.tables.cn4.circulationFrames['cn-001'],
    f=>f.packs.cn.items[0].versions[0].images.pop()
  ]){const f=fixture();mutate(f);assert.throws(()=>validateCountry(f.entry,'cn',f.packs.cn))}
});
test('full audit detects global totals lost by a partial-country replacement',async()=>{const f=fixture();f.entry.counts.items=1;await assert.rejects(audit({all:true,fetchImpl:f.fetchImpl}),/Global counts disagree/)});
test('unavailable image, missing CORS and cached pointer are observable failures',async()=>{
  const a=fixture();await assert.rejects(audit({media:true,fetchImpl:(url,options)=>options.method==='HEAD'?new Response(null,{status:403}):a.fetchImpl(url,options)}),/Unavailable/);
  const b=fixture();await assert.rejects(audit({fetchImpl:async(url,options)=>{const r=await b.fetchImpl(url,options);r.headers.delete('access-control-allow-origin');return r}}),/CORS/);
  const c=fixture();await assert.rejects(audit({fetchImpl:async(url,options)=>{const r=await c.fetchImpl(url,options);r.headers.set('cache-control','max-age=3600');return r}}),/no-store/);
});
test('entry changes during reading are rejected even without a revision change',async()=>{
  const f=fixture();await assert.rejects(audit({fetchImpl:async(url,options)=>{if(url===ENTRY&&f.entryReads===1)f.entry.counts.items++;return f.fetchImpl(url,options)}}),/Entry changed/);
});
test('resource URLs reject credentials and the separate art namespace',()=>{
  assert.throws(()=>resourceURL('https://user:secret@assets.halfbvg.com/currency-atlas/a.json'),/credentials/);
  assert.throws(()=>resourceURL('https://assets.halfbvg.com/currency-atlas/a.json?Signature=example'),/credentials/);
  assert.throws(()=>resourceURL('https://assets.halfbvg.com/where-is-art/content/current.json'),/currency-atlas/);
  assert.equal(resourceURL('./published/a.json'),'https://assets.halfbvg.com/currency-atlas/published/a.json');
});
