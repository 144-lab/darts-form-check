import { describe, expect, it } from 'vitest';
import { detectPhases } from './phases';
import { throwFrames } from './testutil';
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
