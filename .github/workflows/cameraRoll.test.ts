import { describe, expect, it } from 'vitest';
import { applyRoll, estimateRoll, toRelative } from './cameraRoll';
import { lineAngleDeg } from './geometry';
import { makeFrame } from './testutil';
describe('cameraRoll', () => {
  it('roll correction restores horizontal eye line', () => {
    // eyes tilted +6deg (right down)
    const dy=Math.tan(6*Math.PI/180)*0.06;
    const f=makeFrame(0,{},{eyes:{left:{x:0.47,y:0.16},right:{x:0.53,y:0.16+dy},distancePx:60,source:'face'}});
    const [c]=applyRoll([f],6);
    expect(lineAngleDeg(c.eyes!.left,c.eyes!.right)).toBeCloseTo(0,0);
  });
  it('estimateRoll finds tilted horizontal edges, weak image -> 0+warning', () => {
    const W=160,H=120,gray=new Array(W*H).fill(200);
    // anti-aliased tilted lines (multiple horizontals + verticals, roll +4deg)
    const th=4*Math.PI/180;
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const u=x*Math.cos(th)+y*Math.sin(th), v=-x*Math.sin(th)+y*Math.cos(th);
      const du=Math.abs(((u%28)+28)%28), dv=Math.abs(((v%28)+28)%28);
      const d=Math.min(du,28-du,dv,28-dv);
      gray[y*W+x]=Math.max(0,Math.min(255,40+d*90));
    }
    const est=estimateRoll(gray,W,H);
    expect(Math.abs(est.rollDeg-4)).toBeLessThanOrEqual(1);
    const flat=estimateRoll(new Array(W*H).fill(128),W,H);
    expect(flat.rollDeg).toBe(0); expect(flat.warning).toBeTruthy();
  });
  it('relative mode', () => { expect(toRelative(7,2)).toBe(5); });
});
