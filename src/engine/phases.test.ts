import { describe, expect, it } from 'vitest';
import { detectPhases } from './phases';
import { makeFrame, throwFrames } from './testutil';
import { POSE, type FrameSample } from './types';
describe('phases strict order', () => {
  it('setup < takeback <= release <= follow', () => {
    for(const angle of ['front','side','back'] as const){
      const p=detectPhases(throwFrames(), 'right', angle);
      expect(p.setup).toBeLessThan(p.takeback);
      expect(p.takeback).toBeLessThanOrEqual(p.release);
      expect(p.release).toBeLessThanOrEqual(p.follow);
      expect(p.confidence).toBeGreaterThan(0.4);
    }
  });
  it('too few frames -> low confidence fallback', () => {
    expect(detectPhases(throwFrames(3),'right','front').confidence).toBeLessThan(0.4);
  });
});

describe('preparation is not a throw', () => {
  it('ignores low both-hands prep jitter, finds the real throw later', () => {
    const frames: FrameSample[] = [];
    // 0-3s preparation: wrist low (y=0.62, below shoulder 0.30) with jitter.
    for (let i = 0; i < 36; i++) {
      frames.push(makeFrame(i / 12, {
        [POSE.rightWrist]: { x: 0.5 + (i % 2 ? 0.02 : -0.02), y: 0.62 },
        [POSE.rightElbow]: { x: 0.6, y: 0.55 },
      }));
    }
    // 3-6.3s real throw (raised wrist trajectory).
    for (const f of throwFrames()) frames.push({ ...f, t: f.t + 3 });
    const p = detectPhases(frames, 'right', 'front');
    expect(p.setup).toBeGreaterThanOrEqual(3);
    expect(p.follow - p.setup).toBeGreaterThan(0.5);
    expect(p.setup).toBeLessThan(p.takeback);
    expect(p.takeback).toBeLessThanOrEqual(p.release);
    expect(p.release).toBeLessThan(p.follow);
  });
});
