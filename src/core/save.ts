// SaveManager: localStorage checkpoints. Completed work is preserved; an in-progress gesture restarts.
export type Stage = 'customer' | 'unbox' | 'booklet' | 'step' | 'reveal' | 'pack' | 'deliver' | 'reward';

export interface Results {
  placements: Record<string, { sheetId: string; x: number; y: number; rotationDeg: number }>;
  cut: string[];
  holes: string[]; // "partId/holeId"
  folded: string[];
  placed: string[]; // assembly refs
  painted: string[]; // zone ids
  skins: string[];
  decals: string[];
  glued: string[]; // glue path ids "stepId/pathId"
}

export interface OrderProgress {
  orderId: string;
  stage: Stage;
  stepIndex: number;
  results: Results;
}

export interface SaveData {
  version: 1;
  coins: number;
  rewarded: string[];
  completed: string[];
  current: OrderProgress | null;
}

const KEY = 'cardboard-diy-save-v1';

export const emptyResults = (): Results => ({ placements: {}, cut: [], holes: [], folded: [], placed: [], painted: [], skins: [], decals: [], glued: [] });

export class SaveManager {
  data: SaveData;
  constructor() {
    this.data = this.load();
  }
  private load(): SaveData {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw) as SaveData;
        if (d.version === 1) return { ...d, current: d.current ? { ...d.current, results: { ...emptyResults(), ...d.current.results } } : null };
      }
    } catch { /* corrupt save: start fresh */ }
    return { version: 1, coins: 0, rewarded: [], completed: [], current: null };
  }
  save(): void {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* quota */ }
  }
  startOrder(orderId: string): OrderProgress {
    this.data.current = { orderId, stage: 'customer', stepIndex: 0, results: emptyResults() };
    this.save();
    return this.data.current;
  }
  /** Grants coins only the first time an order is completed. Returns coins granted. */
  grantReward(orderId: string, coins: number): number {
    if (!this.data.completed.includes(orderId)) this.data.completed.push(orderId);
    if (this.data.rewarded.includes(orderId)) { this.save(); return 0; }
    this.data.rewarded.push(orderId);
    this.data.coins += coins;
    this.save();
    return coins;
  }
  resetAll(): void {
    localStorage.removeItem(KEY);
    this.data = this.load();
  }
}
