import * as storage from './pdf-store.mjs';
import {fingerprint,loadStore,backupPages} from './pdf-store.mjs';
import pkg from './package.json';
import style from './pdf.css';

const base=__webpack_public_path__+'pdfjs-'+pkg.dependencies['pdfjs-dist']+'/';
const moduleUrl=new URL(base+'pdf.js',document.baseURI).href;
const sheet=document.createElement('style');sheet.textContent=style;document.head.append(sheet);

export async function initialize(widget,{el,btn,say,client,changed,openPanel}){
  const {context,content:book}=widget;
  const host=book.node;
  host.classList.add('rn','rn-reader');
  const bar=el('div','rn-pdfbar'),outer=el('div','rn-scroll'),pages=el('div','rn-pages');
  const state=el('span','','正在打开 PDF…');
  state.setAttribute('role','status');bar.append(state);outer.tabIndex=0;outer.append(pages);host.replaceChildren(bar,outer);
  const status=(s,error=false)=>{state.textContent=s;state.classList.toggle('rn-error',error)};
  const pageInput=el('input');pageInput.type='number';pageInput.min='1';pageInput.value='1';pageInput.setAttribute('aria-label','跳转页码');
  let store,loading,disposed=false,observer,resize,scale=1,width=0,failed=false;
  const live=new Map(),mounted=new Set();
  function unmount(i){
    const slot=live.get(i);if(!slot)return;
    live.delete(i);mounted.delete(slot.node);
    slot.task?.cancel();slot.layer?.cancel();
    if(slot.canvas)slot.canvas.width=slot.canvas.height=0;
    slot.node.replaceChildren();slot.page?.cleanup();
  }
  widget.disposed.connect(()=>{
    disposed=true;observer?.disconnect();resize?.disconnect();
    for(const i of live.keys())unmount(i);
    store?.close();loading?.destroy().catch(()=>{});
  });
  await context.ready;
  if(disposed)return;
  const raw=context.model.toString();
  const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(raw):Uint8Array.from(atob(raw),c=>c.charCodeAt(0));
  const [pdf,hash]=await Promise.all([import(/* webpackIgnore: true */ moduleUrl),fingerprint(bytes)]);
  if(disposed)return;
  pdf.GlobalWorkerOptions.workerSrc=new URL('pdf.worker.js',moduleUrl).href;
  loading=pdf.getDocument({data:bytes,cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/',wasmUrl:base+'wasm/',iccUrl:base+'iccs/',isEvalSupported:false});
  const doc=await loading.promise;
  if(disposed)return;
  const first=await doc.getPage(1);
  const initial=first.getViewport({scale:1});
  try{store=await loadStore(hash,doc.numPages,client(storage))}
  catch(error){say(error.status===404?'请重启已升级的 Jupyter 服务以启用 SQLite':'批注数据库不可用，当前只读。请检查 Jupyter 服务并重新打开。')}
  if(disposed){store?.close();return}
  const notes=store?.pages||new Map(),count=doc.numPages;
  const saveLabel=!store?'数据库不可用 · 只读':store.migrationWarning?'旧记录迁移异常 · 请保留浏览器数据':'本机 SQLite';
  book.saveLabel=saveLabel;book.canSave=!!store;
  let pending=0;
  const noteStatus=()=>{if(!failed&&!pending)status(saveLabel,!store||store.migrationWarning)};
  noteStatus();
  function save(changedNotes,pos){
    if(!store||disposed)return;
    pending++;
    if(!failed)status('正在保存…');
    store.save(changedNotes?notes:null,pos).catch(e=>{
      failed=true;status('未保存，请导出备份',true);say(e.status===409?e.message:'保存失败，请导出备份后重新打开');
    }).finally(()=>{pending--;noteStatus()});
  }
  let position=store?.position;
  const positionStore={getMetadata:()=>position,setMetadata:(_,v)=>{position=v;save(false,v)}};
  const widgets=Array.from({length:count},(_,i)=>{
    const node=el('div','rn-sheet');node.dataset.windowedListIndex=i;node.setAttribute('aria-label','第 '+(i+1)+' 页');
    node.style.aspectRatio=initial.width+' / '+initial.height;
    pages.append(node);
    const model={id:hash+'-'+i,type:'pdf',getMetadata:()=>notes.get(i),
      setMetadata:(_,list)=>{if(list?.length)notes.set(i,list);else notes.delete(i);save(true)},
      deleteMetadata:()=>{notes.delete(i);save(true)}};
    return {model,node};
  });
  function mount(i){
    if(live.has(i))return live.get(i).ready;
    const {node}=widgets[i],slot={node};
    live.set(i,slot);mounted.add(node);
    const valid=()=>live.get(i)===slot&&!disposed;
    slot.ready=(async()=>{
      const page=await doc.getPage(i+1);if(!valid())return;
      slot.page=page;
      const unit=page.getViewport({scale:1});
      node.style.aspectRatio=unit.width+' / '+unit.height;
      const viewport=page.getViewport({scale:width/unit.width});
      const ratio=Math.min(devicePixelRatio||1,2,Math.sqrt(6500000/(viewport.width*viewport.height)));
      const canvas=slot.canvas=el('canvas'),layer=el('div','rn-pdftext');
      canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);
      layer.style.setProperty('--total-scale-factor',String(viewport.scale*viewport.userUnit));
      node.replaceChildren(canvas,layer);
      slot.task=page.render({canvas,viewport,transform:[ratio,0,0,ratio,0,0]});
      slot.layer=new pdf.TextLayer({textContentSource:page.streamTextContent(),container:layer,viewport});
      await Promise.all([slot.task.promise,slot.layer.render()]);
      if(valid())book.refreshMarks?.();
    })().catch(()=>{if(valid())node.replaceChildren(el('div','rn-blank','本页无法渲染，请尝试原生 PDF 阅读器。'))});
    return slot.ready;
  }
  function fit(){
    if(disposed||!outer.clientWidth)return;
    const next=Math.round(Math.min(1060,Math.max(220,outer.clientWidth-34))*scale);
    if(next===width)return;
    const index=Number(pageInput.value)-1,current=widgets[index]?.node;
    const offset=current?(outer.scrollTop-current.offsetTop)/Math.max(1,current.offsetHeight):0;
    const prev=width;width=next;pages.style.setProperty('--paper',width+'px');
    if(prev&&current)outer.scrollTop=current.offsetTop+offset*current.offsetHeight;
    for(const i of [...live.keys()]){unmount(i);mount(i)}
  }
  function zoom(delta){
    scale=delta?Math.min(2.5,Math.max(.5,scale+delta)):1;
    fit();fitBtn.textContent=scale===1?'适宽':Math.round(scale*100)+'%';
  }
  const fitBtn=btn('适宽','恢复适宽',()=>zoom(0));
  const go=async i=>{
    if(!Number.isInteger(i)||!widgets[i])return;
    outer.scrollTop=widgets[i].node.offsetTop;
    await mount(i);
  };
  pageInput.max=String(count);
  const navigate=()=>{const i=Math.min(count,Math.max(1,Math.trunc(+pageInput.value)||1))-1;pageInput.value=String(i+1);book.onNavigate?.(i);go(i)};
  pageInput.onchange=navigate;pageInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();navigate();pageInput.blur()}};
  const file=el('input');file.type='file';file.accept='.json';file.hidden=true;
  function backup(){
    book.flushPosition?.();
    const data=JSON.stringify({version:1,hash,pages:[...notes],position});
    const url=URL.createObjectURL(new Blob([data],{type:'application/json'}));
    const a=el('a');a.download=context.path.split('/').pop()+'.notes.json';a.href=url;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  file.onchange=async()=>{
    const f=file.files[0];file.value='';if(!f)return;
    try{
      const data=JSON.parse(await f.text()),incoming=backupPages(data,hash,count);
      if(disposed)return;
      const known=new Set([...notes.values()].flat().map(n=>n.id));let added=0;
      for(const [i,list] of incoming){
        const extra=list.filter(n=>!known.has(n.id));added+=extra.length;
        if(extra.length)notes.set(i,[...(notes.get(i)||[]),...extra]);
      }
      if(added)save(true);
      if(!position&&data.position&&Number.isInteger(data.position.index)&&widgets[data.position.index]&&data.position.cellId===widgets[data.position.index].model.id&&Number.isFinite(data.position.fraction))positionStore.setMetadata(null,data.position);
      changed();say('已合并 '+added+' 条批注，原有批注保留');
    }catch{say('无法导入，请选择同一份 PDF 的有效批注备份')}
  };
  bar.replaceChildren(btn('阅读批注','打开批注侧栏',openPanel,'rn-primary'),pageInput,el('span','','/ '+count+' 页'),
    btn('−','缩小',()=>zoom(-.2)),fitBtn,btn('+','放大',()=>zoom(.2)),
    btn('导出','导出 PDF 批注与进度',backup),btn('导入','合并本文件的批注备份',()=>file.click()),file,state);
  if(!store){
    for(const button of bar.querySelectorAll('button'))if(['导入','导出'].includes(button.textContent))button.disabled=true;
  }
  fit();if(!width){width=720;pages.style.setProperty('--paper','720px')}
  resize=new ResizeObserver(fit);resize.observe(outer);
  observer=new IntersectionObserver(rows=>{
    for(const r of rows){
      const i=Number(r.target.dataset.windowedListIndex);
      if(r.isIntersecting)mount(i);else unmount(i);
    }
    book.refreshMarks?.();
  },{root:outer,rootMargin:'240px 0px'});
  Object.assign(book,{isPDF:true,widgets,mounted,outerNode:outer,positionStore,scrollToItem:go,
    scrollTo:y=>{outer.scrollTop=y},setPage:i=>{if(document.activeElement!==pageInput)pageInput.value=String(i+1)}});
  for(const w of widgets)observer.observe(w.node);
  context.model.contentChanged.connect(()=>status('文件内容有变化，请重新打开',true));
  changed();
}
