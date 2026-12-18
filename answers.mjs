// Keep the original message reference and a plain-text snapshot independently.
export function answerAt(model,index,text){
  const m=model?.messages?.[index],row=m?.content??m;
  const sender=row?.sender,author=sender?.display_name||sender?.name||sender?.username||'聊天';
  if(!row||row.deleted||!text||!Number.isInteger(index))return null;
  const self=!!model.user?.username&&sender?.username===model.user.username;
  return {ai:!self,mode:'citation',author:String(self?'我':author).slice(0,120),text,
    chat:String(model.name||''),message:String(row.id||m.id||'')};
}
export function asMarkdown(answer){
  // Store pasted material as literal text. Markdown must not run embedded HTML or load images.
  const escape=s=>s.replace(/[\\`*_{}[\]()<>#+!|~$&-]/g,'\\$&');
  const head=escape(answer.author.replace(/[\r\n]+/g,' '))+' · 对话摘录';
  return '> **'+head+'**\n>\n'+answer.text.split(/\r?\n/).map(s=>'> '+escape(s)).join('\n');
}
export function chatPath(path){
  return typeof path==='string'&&/\.chat$/i.test(path)&&!/(^\/|[:\\?#\x00-\x1f]|(?:^|\/)\.\.(?:\/|$))/.test(path);
}
export function originFor(messages,index,origins){
  // Only use a source whose quote occurs in the immediately preceding user turn.
  for(let i=index-1;i>=0;i--){
    const row=messages[i].content??messages[i];
    if(row.deleted)continue;
    if(row.sender?.username!==origins.username)continue;
    return origins.items.find(o=>String(row.body||'').includes(o.block.trim()))||null;
  }
  return null;
}
