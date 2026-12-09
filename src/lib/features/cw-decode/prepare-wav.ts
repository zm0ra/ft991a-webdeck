import { pcmToWav } from '../../modem/client';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?/-():\'"=+_@!';
const patterns = [
  '.-', '-...', '-.-.', '-..', '.', '..-.', '--.', '....', '..', '.---', '-.-', '.-..', '--',
  '-.', '---', '.--.', '--.-', '.-.', '...', '-', '..-', '...-', '.--', '-..-', '-.--', '--..',
  '-----', '.----', '..---', '...--', '....-', '.....', '-....', '--...', '---..', '----.',
  '.-.-.-', '--..--', '..--..', '-..-.', '-....-', '-.--.', '-.--.-', '---...', '.----.', '.-..-.', '-...-', '.-.-.', '..--.-', '.--.-.', '-.-.--'
];
const rate = 48000;

export function cwDurationMs(text:string,wpm:number):number {
  const words=text.split(' ');
  let units=(words.length-1)*7;
  for(const word of words){
    units+=(word.length-1)*3;
    for(const letter of word){
      const pattern=patterns[alphabet.indexOf(letter)];
      if(!pattern)throw new Error('Nieobsługiwany znak CW.');
      units+=pattern.length-1;
      for(const mark of pattern)units+=mark==='-'?3:1;
    }
  }
  return units*1200/wpm;
}

export function prepareCwWav(text:string, wpm:number, hz:number) {
  if (!Number.isInteger(wpm) || wpm < 8 || wpm > 40 || !Number.isInteger(hz) || hz < 300 || hz > 1000)
    throw new Error('Ustaw prędkość 8 do 40 WPM i ton 300 do 1000 Hz.');
  if (text.length > 240 || !text.trim()) throw new Error('Wpisz od 1 do 240 znaków.');
  const words = text.trim().split(/\s+/).map(word => Array.from(word,char => {
    const index = alphabet.indexOf(char.toUpperCase());
    if (index < 0 || char.toUpperCase().length !== 1) throw new Error('Nieobsługiwany znak CW: ' + char);
    return patterns[index];
  }));
  const runs:number[] = [-3];
  words.forEach((word, wi) => {
    if (wi) runs.push(-7);
    word.forEach((code, ci) => {
      if (ci) runs.push(-3);
      Array.from(code).forEach((mark, mi) => {
        if (mi) runs.push(-1);
        runs.push(mark === '.' ? 1 : 3);
      });
    });
  });
  runs.push(-10);
  const unit = rate * 1.2 / wpm;
  const length = Math.round(runs.reduce((sum,n) => sum + Math.abs(n),0)*unit);
  if (length > rate * 150) throw new Error('Skróć tekst albo zwiększ prędkość. Limit nagrania to 150 sekund.');
  const pcm = new Int16Array(length);
  let units = 0, start = 0;
  for (const run of runs) {
    units += Math.abs(run);
    const end = Math.round(units * unit);
    if (run > 0) {
      for (let i=start;i<end;i++) {
        const ramp = Math.min(1,(i-start)/240,(end-1-i)/240);
        pcm[i] = Math.round(12000 * ramp * Math.sin(2*Math.PI*hz*(i-start)/rate));
      }
    }
    start = end;
  }
  return { wav:pcmToWav(pcm, rate, 150), duration:length/rate, morse:words.map(word=>word.join(' ')).join(' / ') };
}
