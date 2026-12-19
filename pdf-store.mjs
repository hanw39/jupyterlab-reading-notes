// A document is identified by its bytes. Neither its path nor the PDF is stored.
export async function fingerprint(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
}
export function backupPages(data,hash,count){
  if(data?.version!==1||data.hash!==hash||!Array.isArray(data.pages))throw Error('备份不属于这份 PDF');
  const ids=new Set(),pages=new Map();
  for(const [page,notes] of data.pages){
    if(!Number.isInteger(page)||page<0||page>=count||pages.has(page)||!Array.isArray(notes))throw Error('备份页码有误');
    for(const n of notes){
      if(!n||typeof n.id!=='string'||!n.id||ids.has(n.id)||!Number.isInteger(n.start)||n.start<0||
        !['quote','left','right','body'].every(k=>typeof n[k]==='string')||!n.quote||
        !['gold','mint','rose','blue','line'].includes(n.color)||
        !Array.isArray(n.replies)||n.replies.some(r=>typeof r?.text!=='string'))throw Error('备份格式有误');
      ids.add(n.id);
    }
    pages.set(page,notes);
  }
  return pages;
}
async function openLegacy(){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('jupyterlab-reading-notes',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('documents');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  return db;
}
function legacyRead(db,key){return new Promise((resolve,reject)=>{
    const req=db.transaction('documents').objectStore('documents').get(key);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
}
// Use the existing authenticated Jupyter transport. The PDF itself never enters this API.
export function makeAPI(connection,settings){
  const prefix=settings.baseUrl.replace(/\/?$/,'/')+'api/reading-notes/v1/';
  return async function request(key,value){
    const body=value?JSON.stringify(value):undefined;
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try{
      const r=await connection.makeRequest(prefix+key,{
        method:body?'PUT':'GET',body,cache:'no-store',signal:controller.signal,
        keepalive:!!body&&body.length<14000,headers:{'Content-Type':'application/json'}
      },settings);
      if(!r.ok){
        const error=new Error(r.status===409?'其他窗口已更新批注，请先导出备份再重新打开':'无法连接本机批注数据库');
        error.status=r.status;throw error;
      }
      return await r.json();
    }finally{clearTimeout(timer)}
  };
}

export function sqliteStore(request,hash,saved){
  let revision=saved.revision,tail=Promise.resolve(),conflict=false;
  return {pages:new Map(saved.pages),position:saved.position,close(){},
    save(pages,pos){
      // Capture the caller's snapshot now. Serialize writes to keep revisions ordered.
      const data={op:'save'};
      if(pages)data.pages=structuredClone([...pages]);
      if(pos)data.position={...pos};
      const task=async()=>{
        if(conflict)throw Error('其他窗口已更新批注，请先导出备份再重新打开');
        if(pages)data.revision=revision;
        try{
          const result=await request(hash,data);
          // A position-only save must not adopt a different window's note revision.
          if(pages)revision=result.revision;
        }catch(e){if(e.status===409)conflict=true;throw e}
      };
      const write=tail.then(task);
      tail=write.catch(()=>{});
      return write;
    }};
}

const local=()=>['localhost','127.0.0.1','[::1]'].includes(globalThis.location?.hostname);
const validHash=/^[a-f0-9]{64}$/;
let migrating;
async function migrateAll(request){
  if(!local()||!globalThis.indexedDB)return {added:0,errors:[]};
  if(indexedDB.databases&&!(await indexedDB.databases()).some(d=>d.name==='jupyterlab-reading-notes')){
    return {added:0,errors:[]};
  }
  const db=await openLegacy(),errors=[];
  let added=0;
  try{
    const keys=await new Promise((ok,fail)=>{
      const req=db.transaction('documents').objectStore('documents').getAllKeys();
      req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);
    });
    const hashes=new Set(keys.map(k=>String(k).replace(/:position$/,'')).filter(k=>validHash.test(k)));
    if(!hashes.size)return {added,errors};
    const {instance}=await request('status');
    if(!/^[a-f0-9]{32}$/.test(instance))throw Error('未识别的本机批注数据库');
    for(const hash of hashes){
      try{
        const [saved,pos]=await Promise.all([legacyRead(db,hash),legacyRead(db,hash+':position')]);
        const payload={op:'migrate',pages:saved?.pages||[]};
        if(pos)payload.position=pos;
        const key='rn:import:'+instance+':'+hash;
        const stamp=await fingerprint(new TextEncoder().encode(JSON.stringify(payload)));
        try{if(localStorage.getItem(key)===stamp)continue}catch{}
        const result=await request(hash,payload);
        added+=result.added;
        // Keep old records intact. A new SQLite instance can recover them again.
        try{localStorage.setItem(key,stamp)}catch{}
      }catch{errors.push(hash)}
    }
  }finally{db.close()}
  return {added,errors};
}

export function migrate(request){
  return migrating??=migrateAll(request);
}

export async function loadStore(hash,count,request){
  if(!local())throw Error('本机 SQLite 仅支持本机 JupyterLab');
  const migration=await migrate(request).catch(error=>({errors:error.status===404?[]:[hash]}));
  const saved=await request(hash);
  if(!Number.isSafeInteger(saved.revision)||saved.revision<0)throw Error('数据库版本无效');
  backupPages({version:1,hash,pages:saved.pages},hash,count);
  const store=sqliteStore(request,hash,saved);
  store.migrationWarning=migration.errors.includes(hash);
  return store;
}
