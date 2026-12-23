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

describe('front depth throw vs setup micro-motion', () => {
  it('raised setup micro-motion (0.57s) is not chosen over later depth throw', () => {
    const frames: FrameSample[] = [];
    // Raised but still setup 12.20-12.77s: tiny jitter, elbow folded constant.
    for (let i = 0; i < 8; i++) frames.push(makeFrame(12.2 + i * 0.08, {
      [POSE.rightWrist]: { x: 0.53 + (i % 2 ? 0.004 : -0.004), y: 0.25, z: 0 },
      [POSE.rightElbow]: { x: 0.66, y: 0.42 },
    }));
    // Gap hands down, then real front throw: elbow extends, forearm
    // apparent length grows, wrist z moves toward camera.
    for (let i = 0; i < 6; i++) frames.push(makeFrame(13 + i * 0.1, {
      [POSE.rightWrist]: { x: 0.5, y: 0.62 }, [POSE.rightElbow]: { x: 0.6, y: 0.55 },
    }));
    for (let i = 0; i < 24; i++) {
      const u = i / 23;
      const ext = u < 0.4 ? 0 : (u - 0.4) / 0.6; // extension phase
      frames.push(makeFrame(14 + i / 12, {
        [POSE.rightWrist]: { x: 0.53 + 0.03 * ext, y: 0.25 - 0.02 * ext, z: -0.35 * ext },
        [POSE.rightElbow]: { x: 0.66 - 0.06 * ext, y: 0.42 - 0.1 * ext },
      }));
    }
    const p = detectPhases(frames, 'right', 'front');
    expect(p.setup).toBeGreaterThan(13.5);
    expect(p.follow - p.setup).toBeGreaterThan(0.5);
    expect(p.setup).toBeLessThan(p.takeback);
    expect(p.release).toBeLessThanOrEqual(p.follow);
  });
});

describe('release-first bidirectional', () => {
  it('DARTSLIVE-like small right-half player: phases ordered, not setup-clustered', () => {
    const frames = throwFrames().map((f) => ({ ...f, pose: f.pose!.map((l) => ({
      ...l, x: 0.55 + (l.x - 0.5) * 0.45, y: 0.25 + (l.y - 0.3) * 0.45 })) }));
    const p = detectPhases(frames, 'right', 'front');
    expect(p.setup).toBeLessThan(p.takeback);
    expect(p.takeback).toBeLessThanOrEqual(p.release);
    expect(p.release).toBeLessThan(p.follow);
    expect(p.follow - p.setup).toBeGreaterThan(0.5);
  });
  it('setup is before takeback even when follow pose is stable longest', () => {
    const frames = [...throwFrames()];
    for (let i = 0; i < 36; i++) frames.push(makeFrame(3.4 + i / 12, {
      [POSE.rightWrist]: { x: 0.60, y: 0.28 }, [POSE.rightElbow]: { x: 0.64, y: 0.38 } }));
    const p = detectPhases(frames, 'right', 'front');
    expect(p.setup).toBeLessThan(1.5);
    expect(p.release).toBeLessThan(p.follow);
  });
});
