import { describe, expect, it } from 'vitest';
import { analyzeEyeTilt, decideEyeSource } from './eyeTilt';
import { makeFrame } from './testutil';
import { POSE, type FrameSample } from './types';
const phases={setup:0,takeback:0.5,release:1,follow:1.5,confidence:0.9};
function tiltFrame(t:number,deg:number,distPx=60):FrameSample{
  const dy=Math.tan(deg*Math.PI/180)*0.06;
  return makeFrame(t,{[POSE.rightWrist]:{x:0.8,y:0.6}},{eyes:{left:{x:0.47,y:0.16},right:{x:0.53,y:0.16+dy},distancePx:distPx,source:'face'}});
}
describe('eyeTilt', () => {
  it('accuracy 0/+5/-5 deg', () => {
    for(const deg of [0,5,-5]){
      const frames=Array.from({length:19},(_,i)=>tiltFrame(i/12,deg));
      const r=analyzeEyeTilt(frames,phases,'right');
      expect(r.source).toBe('face');
      expect(r.phaseValues.setup!).toBeCloseTo(deg,0);
    }
  });
  it('small face (<25px) locks whole video to pose estimate', () => {
    const frames=Array.from({length:10},(_,i)=>tiltFrame(i/12,3,18));
    expect(decideEyeSource(frames)).toBe('pose');
    expect(analyzeEyeTilt(frames,phases,'right').estimate).toBe(true);
  });
  it('brief hand occlusion interpolated', () => {
    const frames=Array.from({length:19},(_,i)=>tiltFrame(i/12,2));
    // wrist over right eye for 2 frames around takeback
    frames[6]=makeFrame(6/12,{[POSE.rightWrist]:{x:0.53,y:0.16}},{eyes:frames[6].eyes});
    frames[7]=makeFrame(7/12,{[POSE.rightWrist]:{x:0.53,y:0.16}},{eyes:frames[7].eyes});
    const r=analyzeEyeTilt(frames,phases,'right');
    expect(r.phaseValues.takeback).not.toBeNull();
    expect(r.phaseOccluded.takeback).toBe(true);
  });
  it('occlusion >0.3s at phase -> unmeasurable', () => {
    const frames=Array.from({length:25},(_,i)=>tiltFrame(i/12,2));
    for(let i=10;i<=16;i++) frames[i]=makeFrame(i/12,{[POSE.rightWrist]:{x:0.53,y:0.16}},{eyes:frames[i].eyes});
    const r=analyzeEyeTilt(frames,{...phases,release:13/12},'right');
    expect(r.phaseValues.release).toBeNull();
  });
});
