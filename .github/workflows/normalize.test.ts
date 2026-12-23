import { describe, expect, it } from 'vitest';
import { referenceLength } from './normalize';
import { makePose } from './testutil';
import { POSE } from './types';
describe('normalize fallback', () => {
  it('full body -> height', () => { expect(referenceLength(makePose())?.kind).toBe('height'); });
  it('no ankles -> torso', () => {
    const p=makePose({[POSE.leftAnkle]:{visibility:0.1},[POSE.rightAnkle]:{visibility:0.1}});
    expect(referenceLength(p)?.kind).toBe('torso');
  });
  it('upper body only -> shoulder width', () => {
    const p=makePose({[POSE.leftAnkle]:{visibility:0},[POSE.rightAnkle]:{visibility:0},[POSE.leftHip]:{visibility:0},[POSE.rightHip]:{visibility:0}});
    expect(referenceLength(p)?.kind).toBe('shoulderWidth');
  });
});
