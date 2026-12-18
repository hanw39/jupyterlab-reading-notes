// Store the quote in the unsent chat draft, never in notebook metadata.
export function withQuote(draft, filename, number, text, code=false) {
  const name=filename.replace(/[\r\n]+/g,' ');
  const source='> '+name+' · 第 '+number+' 格';
  let body=text.replace(/\r\n?/g,'\n');
  if(code){
    const fence='`'.repeat(Math.max(3,...Array.from(body.matchAll(/`+/g),m=>m[0].length+1)));
    body=fence+'\n'+body+'\n'+fence;
  }
  const block=source+'\n'+body.split('\n').map(line=>'> '+line).join('\n')+'\n\n';
  if(draft.startsWith(block))return draft;
  return block+draft;
}
