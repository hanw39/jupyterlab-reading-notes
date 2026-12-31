export function localVoice(voices: SpeechSynthesisVoice[], lang: string) {
  const matches = voices.filter(
    (v) => v.localService && v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase()
  );
  return (
    matches.find((v) => /^(Daniel|Samantha)\b/i.test(v.name)) ||
    matches.find((v) => v.default) ||
    matches[0]
  );
}

// Chromium may populate its device voices after the first getVoices() call.
export async function waitForVoice(synth: SpeechSynthesis, lang: string) {
  if (!synth) return;
  const voices = synth.getVoices();
  const voice = localVoice(voices, lang);
  if (voice || !synth.addEventListener) return voice;
  return new Promise<SpeechSynthesisVoice | undefined>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      synth.removeEventListener('voiceschanged', changed);
      resolve(localVoice(synth.getVoices(), lang));
    };
    const changed = () => {
      if (localVoice(synth.getVoices(), lang)) finish();
    };
    const timer = setTimeout(finish, 750);
    synth.addEventListener('voiceschanged', changed);
  });
}

export function excerpt(text: string, start: number, end: number) {
  const left =
    text
      .slice(Math.max(0, start - 160), start)
      .split(/[!?。！？\n]|\.\s/)
      .pop() ?? '';
  const right = text.slice(end, end + 160).split(/(?<=[!?。！？\n])|(?<=\.)(?=\s|[A-Z])/)[0];
  return (left + text.slice(start, end) + right).trim();
}
