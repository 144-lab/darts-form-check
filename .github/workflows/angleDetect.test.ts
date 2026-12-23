import { describe, expect, it } from 'vitest';
import { detectAngle } from './angleDetect';
import { makeFrame } from './testutil';
import { POSE } from './types';
const frames=(over:any,face=true)=>Array.from({length:10},(_,i)=>makeFrame(i/12,over,{faceValid:face}));
describe('angleDetect', () => {
  it('front: wide shoulders + face', () => {
    const r=detectAngle(frames({})); expect(r.angle).toBe('front'); expect(r.confidence).toBeGreaterThan(0.6);
  });
  it('back: wide shoulders, no face', () => {
    expect(detectAngle(frames({},false)).angle).toBe('back');
  });
  it('side: narrow shoulders', () => {
    const r=detectAngle(frames({[POSE.leftShoulder]:{x:0.47},[POSE.rightShoulder]:{x:0.53},[POSE.leftHip]:{x:0.48},[POSE.rightHip]:{x:0.52}}));
    expect(r.angle).toBe('side');
  });
  it('boundary 0.5-0.7 ratio -> low confidence', () => {
    const r=detectAngle(frames({[POSE.leftShoulder]:{x:0.42},[POSE.rightShoulder]:{x:0.58}}));
    expect(r.confidence).toBeLessThan(0.65);
  });
});
