import { describe, expect, it } from 'vitest';
import { detectBlackBars, inverseMapPoint, isBlackout, isPersonSwitch, pickForeground, resizeRoi, roiInVideoSpace, ROI_PRESETS } from './roi';
import { makePose } from './testutil';
describe('roi', () => {
  it('presets match spec', () => {
    expect(ROI_PRESETS[0].roi).toEqual({x0:0.5,y0:0,x1:1,y1:0.82});
    expect(ROI_PRESETS[1].roi).toEqual({x0:0.43,y0:0,x1:0.93,y1:0.82});
    expect(ROI_PRESETS[2].roi).toEqual({x0:0.58,y0:0.02,x1:0.92,y1:0.82});
  });
  it('black bars + inverse mapping roundtrip', () => {
    const cols=[0,0,...Array(16).fill(120),0,0];
    const content=detectBlackBars(cols, Array(10).fill(100));
    expect(content.x0).toBeCloseTo(0.1); expect(content.x1).toBeCloseTo(0.9);
    const roi=roiInVideoSpace(ROI_PRESETS[0].roi, content);
    const p=inverseMapPoint({x:0,y:0}, roi);
    expect(p.x).toBeCloseTo(0.5); expect(p.y).toBeCloseTo(0);
    expect(inverseMapPoint({x:1,y:1},{x0:0.5,y0:0,x1:1,y1:0.82})).toEqual({x:1,y:0.82});
  });
  it('portrait letterbox: tall top/bottom bars kept, preset inside strip', () => {
    const rows=[...Array(15).fill(0),...Array(10).fill(120),...Array(15).fill(0)];
    const content=detectBlackBars(Array(20).fill(60), rows);
    expect(content.y0).toBeCloseTo(0.375); expect(content.y1).toBeCloseTo(0.625);
    const roi=roiInVideoSpace(ROI_PRESETS[0].roi, content);
    expect(roi.x0).toBeCloseTo(0.5); expect(roi.y0).toBeCloseTo(0.375);
    expect(roi.y1).toBeCloseTo(0.375+0.82*0.25);
  });
  it('resize handles clamp and keep min size', () => {
    const r={x0:0.5,y0:0.4,x1:1,y1:0.6};
    expect(resizeRoi(r,'w',-0.1,0).x0).toBeCloseTo(0.4);
    expect(resizeRoi(r,'se',0.5,0.5)).toEqual({x0:0.5,y0:0.4,x1:1,y1:1});
    const tiny=resizeRoi(r,'e',-0.49,0); expect(tiny.x1-tiny.x0).toBeCloseTo(0.08);
  });
  it('foreground lock picks larger centered person', () => {
    const big=makePose();
    const small=makePose().map(l=>({x:0.1+(l.x-0.5)*0.3,y:0.2+(l.y-0.5)*0.3,visibility:0.9}));
    expect(pickForeground([small,big],null)).toBe(big);
  });
  it('person switch and blackout', () => {
    expect(isPersonSwitch({x:0.5,y:0.5},{x:0.9,y:0.5},0.24)).toBe(true);
    expect(isPersonSwitch({x:0.5,y:0.5},{x:0.55,y:0.5},0.24)).toBe(false);
    expect(isBlackout(5,50)).toBe(true); expect(isBlackout(80,2000)).toBe(false);
  });
});
