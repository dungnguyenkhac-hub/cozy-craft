import { beforeEach, describe, expect, it } from 'vitest';

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const { SaveManager } = await import('../src/core/save.ts');

describe('SaveManager', () => {
  beforeEach(() => store.clear());
  it('grants coins once per unique order; replay pays nothing', () => {
    const s = new SaveManager();
    expect(s.grantReward('a', 60)).toBe(60);
    expect(s.grantReward('a', 60)).toBe(0);
    expect(s.grantReward('b', 100)).toBe(100);
    expect(s.data.coins).toBe(160);
  });
  it('checkpoints survive a reload (new SaveManager instance)', () => {
    const s = new SaveManager();
    const p = s.startOrder('toy_car_02');
    p.stage = 'step';
    p.stepIndex = 3;
    p.results.placements.side_l = { sheetId: 'S1', x: 5, y: 5, rotationDeg: 90 };
    p.results.cut.push('side_l');
    s.save();
    const again = new SaveManager();
    expect(again.data.current?.stepIndex).toBe(3);
    expect(again.data.current?.results.placements.side_l.rotationDeg).toBe(90);
    expect(again.data.current?.results.cut).toEqual(['side_l']);
  });
  it('corrupt save falls back to a fresh state', () => {
    store.set('cardboard-diy-save-v1', '{not json');
    expect(new SaveManager().data.coins).toBe(0);
  });
});
