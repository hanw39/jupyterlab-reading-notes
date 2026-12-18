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
export async function loadStore(hash){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('jupyterlab-reading-notes',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('documents');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  const readKey=key=>new Promise((resolve,reject)=>{
    const req=db.transaction('documents').objectStore('documents').get(key);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  const [saved,position]=await Promise.all([readKey(hash),readKey(hash+':position')]);
  let rev=saved?.rev||0;
  return {pages:new Map(saved?.pages),position,close:()=>db.close(),
    save(pages,pos){
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('documents','readwrite'),store=tx.objectStore('documents');
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(tx.error||Error('另一窗口已更新批注，请导出备份后重新打开'));
        if(pos)store.put(pos,hash+':position');
        if(pages){
          const req=store.get(hash);
          req.onsuccess=()=>{
            if((req.result?.rev||0)!==rev){tx.abort();return}
            store.put({pages:[...pages],rev:++rev},hash);
          };
        }
      });
    }};
}
