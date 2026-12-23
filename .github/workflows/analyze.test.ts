import { describe, expect, it } from 'vitest';
import { analyze } from './analyze';
import { throwFrames } from './testutil';
describe('analyze', () => {
  it('front: eye tilt + metrics + feedback', () => {
    const r=analyze(throwFrames(),{handedness:'right',angle:'front',videoKind:'dartslive',rollDeg:0,displayMode:'absolute'});
    expect(r.eyeTilt?.source).toBe('face');
    expect(r.metrics.length).toBeGreaterThan(5);
    expect(r.feedback.good.length).toBeGreaterThan(0);
    expect(r.reference).toBeTruthy();
  });
  it('relative mode zeroes setup angular metrics', () => {
    const r=analyze(throwFrames(),{handedness:'right',angle:'front',videoKind:'normal',rollDeg:0,displayMode:'relative'});
    const setup=r.metrics.find(m=>m.id==='shoulder-tilt-setup');
    expect(Math.abs(setup?.value ?? 99)).toBeLessThan(0.001);
    expect(Math.abs(r.eyeTilt?.phaseValues.setup ?? 99)).toBeLessThan(0.001);
  });
  it('side/back metrics', () => {
    for(const angle of ['side','back'] as const){
      const r=analyze(throwFrames(),{handedness:'left',angle,videoKind:'normal',rollDeg:2,displayMode:'absolute'});
      expect(r.metrics.length).toBeGreaterThan(5);
      expect(r.eyeTilt).toBeNull();
    }
  });
});
