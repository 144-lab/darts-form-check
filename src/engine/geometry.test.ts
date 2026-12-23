import { describe, expect, it } from 'vitest';
import { jointAngleDeg, lineAngleDeg, median, percentile, rotatePoint } from './geometry';
describe('geometry', () => {
  it('line angle sign: right-down positive', () => {
    expect(lineAngleDeg({x:0,y:0},{x:1,y:0})).toBeCloseTo(0);
    expect(lineAngleDeg({x:0,y:0},{x:1,y:Math.tan(5*Math.PI/180)})).toBeCloseTo(5,5);
    expect(lineAngleDeg({x:0,y:0},{x:1,y:-Math.tan(15*Math.PI/180)})).toBeCloseTo(-15,5);
  });
  it('joint angle', () => {
    expect(jointAngleDeg({x:0,y:1},{x:0,y:0},{x:1,y:0})).toBeCloseTo(90);
    expect(jointAngleDeg({x:-1,y:0},{x:0,y:0},{x:1,y:0})).toBeCloseTo(180);
  });
  it('median/percentile/rotate', () => {
    expect(median([3,1,2])).toBe(2);
    expect(percentile([0,10,20,30,40],95)).toBeCloseTo(38);
    const p=rotatePoint({x:1,y:0.5},{x:0.5,y:0.5},90);
    expect(p.x).toBeCloseTo(0.5); expect(p.y).toBeCloseTo(1);
  });
});
