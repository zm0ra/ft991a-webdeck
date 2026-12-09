import { TRACE_MIN_HZ, TRACE_DEFAULT_MAX_HZ, type CwAudioMaxHz, type CwPeak } from './trace-tuning';

// Compare each bin with the surrounding receiver passband. Exclude the
// centre lobe so a sustained carrier cannot become its own background.
export function waterfallContrast(bins:Float32Array, binHz:number, contrast:Float32Array, maxHz:CwAudioMaxHz=TRACE_DEFAULT_MAX_HZ) {
  const first=Math.max(0,Math.floor(TRACE_MIN_HZ/binHz)-1);
  const last=Math.min(bins.length-1,Math.ceil(maxHz/binHz)+1);
  const stride=Math.max(1,Math.round(15/binHz));
  const neighbors=new Float32Array(16);
  for(let i=first;i<=last;i++) {
    for(let n=0;n<8;n++) {
      const offset=(n+2)*stride;
      neighbors[n]=bins[Math.max(0,i-offset)];
      neighbors[n+8]=bins[Math.min(bins.length-1,i+offset)];
    }
    neighbors.sort();
    const floor=Math.max(-100,neighbors[8]);
    contrast[i]=Math.max(0,bins[i]-floor);
  }
}

export function snapTrace(frames:CwPeak[][], hz:number, radius:number):CwPeak|undefined {
  const groups:{tones:number[]; level:number}[]=[];
  for(const peaks of frames) {
    const seen=new Set<object>();
    for(const peak of peaks) {
      if(Math.abs(peak.hz-hz)>radius) continue;
      let group=groups.find(g=>Math.abs(g.tones[0]-peak.hz)<=8);
      if(!group) {group={tones:[],level:peak.level};groups.push(group);}
      if(seen.has(group)) continue;
      seen.add(group);
      group.tones.push(peak.hz);
      group.level=Math.max(group.level,peak.level);
    }
  }
  let best:CwPeak|undefined, score=-Infinity;
  for(const group of groups) {
    if(group.tones.length<2) continue;
    group.tones.sort((a,b)=>a-b);
    const center=group.tones[Math.floor(group.tones.length/2)];
    const rank=group.level-24*Math.abs(center-hz)/radius;
    if(rank>score) {score=rank;best={hz:center,level:group.level};}
  }
  return best;
}
