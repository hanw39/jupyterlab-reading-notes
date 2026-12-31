import {COLORS} from './annotations.mjs';
import {markdown} from './markdown.mjs';

// The editor may outlive a selection. Keep drafts with the owning widget
// while the same notebook or PDF is open, even when switching tabs.
export function createNoteUI({
  el, btn, owner, selected, unit, position, render, jump, update,
  showMessage, followAnswer, quoteInChat
}) {
  const documentDrafts = new WeakMap();

  function swatches(fn,current){
    const box=el('div','rn-swatches');
    for(const [key,label] of Object.entries(COLORS)){
      const b=btn(key==='line'?'U':current===key?'✓':'',label,()=>fn(key),'rn-swatch rn-'+key);
      b.setAttribute('aria-pressed',String(key===current));box.append(b)
    }return box;
  }

  function editor(parent,key,value,save,cancel,label='保存',placeholder='写下你的想法…',rect=null){
    const nb = owner();
    if(!documentDrafts.has(nb))documentDrafts.set(nb,new Map());
    const drafts=documentDrafts.get(nb);
    const area=el('textarea','rn-area');area.rows=3;area.placeholder=placeholder+'（支持 Markdown）';area.setAttribute('aria-label',placeholder);
    area.value=drafts.get(key)??value;area.maxLength=8000;
    area.oninput=()=>drafts.set(key,area.value);
    const preview=el('div','rn-preview');preview.hidden=true;preview.tabIndex=0;
    const togglePreview=btn('预览','预览 Markdown',()=>{
      const show=preview.hidden;
      if(show)preview.replaceChildren(area.value.trim()?markdown(area.value):el('span','rn-hint','输入内容后可预览'));
      area.hidden=show;preview.hidden=!show;
      togglePreview.textContent=show?'编辑':'预览';
      togglePreview.title=show?'编辑 Markdown':'预览 Markdown';
      togglePreview.setAttribute('aria-label',togglePreview.title);
      if(rect)position(parent,rect);
      (show?preview:area).focus();
    },'rn-link rn-preview-toggle');
    function commit(){
      if(!area.value.trim()){if(area.hidden)togglePreview.click();area.focus();return}
      drafts.delete(key);save(area.value);
    }
    area.onkeydown=preview.onkeydown=e=>{
      if(e.isComposing)return;
      if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();commit()}
      if(e.key==='Escape')cancel();
    };
    const row=el('div','rn-row rn-editor-actions');row.append(togglePreview,btn('取消','取消',()=>{drafts.delete(key);cancel()}),btn(label,label+' (⌘ ↵)',commit,'rn-primary'));
    parent.append(area,preview,row);requestAnimationFrame(()=>area.focus());
  }

  function card(e){
    const {cell,note:n,i}=e,box=el('article','rn-card rn-'+n.color+(selected()===e.key?' rn-current':''));
    const change=fn=>update(cell,n.id,fn);
    const meta=el('div','rn-meta');
    meta.append(btn('第 '+(i+1)+' '+unit()+'  ↗','跳转到原文',()=>jump(e.key)),el('span','',n.done?'✓ 已理解':COLORS[n.color]),btn(n.review?'★':'☆',n.review?'移出复习':'加入复习',()=>change(x=>({...x,review:!x.review})),'rn-star'));
    const quote=btn(n.quote,'定位这段原文',()=>jump(e.key),'rn-quote');
    box.append(meta,quote);
    function replyBlock(item,k){
      const part=el('div','rn-text'+(item.ai?' rn-ai':''));
      const header=el('div','rn-meta');
      if(item.mode==='citation'){
        header.append(el('strong','',String(item.author||'对话')+' · 摘录'),
          btn('原对话','查看原始对话',()=>showMessage(item)),btn('追问','引用回答继续追问',()=>followAnswer(item)));
      }else header.append(el('strong','',item.ai?(item.mode==='translate'?'Codex · 历史译文':'Codex · 解答'):(k<0?'我的评论':'我的回复')));
      if(item.mode!=='citation'&&!item.ai)header.append(btn('编辑','编辑文字',()=>{
        part.replaceChildren();editor(part,JSON.stringify(['edit',e.key,k]),item.text,v=>change(x=>{
          if(k<0)x.body=v;else x.replies=x.replies.map((r,i)=>i===k?{...r,text:v}:r);return x
        }),render);
      }));
      part.append(header,markdown(item.text));box.append(part);
    }
    if(n.body)replyBlock({text:n.body},-1);
    n.replies.forEach(replyBlock);
    const actions=el('div','rn-actions'),more=el('div','rn-more');
    function compose(){
      more.replaceChildren();
      editor(more,'reply'+e.key,'',v=>{
        change(x=>({...x,replies:[...x.replies,{ai:false,text:v}]}));
      },render,'保存回复','写下你的理解…');
    }
    actions.append(btn(n.body||n.replies.length?'回复':'写评论','回复或评论',compose),
      btn('问 Codex','引用原文到左侧 Codex，继续输入问题',()=>quoteInChat(cell,n.quote,n),'rn-link'));
    actions.append(btn(n.done?'重新打开':'已理解','切换理解状态',()=>change(x=>({...x,done:!x.done}))),
      btn('···','调整颜色或删除批注',()=>{
        more.replaceChildren(swatches(color=>change(x=>({...x,color})),n.color),btn('删除批注','删除整条批注',()=>{
          more.replaceChildren(el('div','rn-hint','同时删除划线和所有回复？'),btn('取消','取消删除',render),btn('确认删除','确认删除',()=>change(()=>null),'rn-danger'));
        },'rn-danger'));
      }));
    box.append(actions,more);return box;
  }

  return {card, editor, swatches};
}
