export interface Settings {
  handedness: 'right' | 'left';
  angleChoice: 'auto' | 'front' | 'side' | 'back';
  videoKind: 'normal' | 'dartslive';
  roiPresetId: string;
  accuracy: 'full' | 'heavy';
}
export interface HistoryEntry {
  at: string; angle: string; eyeRangeDeg: number | null; summary: string;
}
const SKEY = 'darts-form-check-settings';
const HKEY = 'darts-form-check-history';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SKEY);
    if (raw) return { handedness: 'right', angleChoice: 'auto', videoKind: 'dartslive', roiPresetId: 'dartslive-standard', accuracy: 'full', ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { handedness: 'right', angleChoice: 'auto', videoKind: 'dartslive', roiPresetId: 'dartslive-standard', accuracy: 'full' };
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch { /* ignore */ }
}
export function appendHistory(e: HistoryEntry) {
  try {
    const list: HistoryEntry[] = JSON.parse(localStorage.getItem(HKEY) ?? '[]');
    list.unshift(e);
    localStorage.setItem(HKEY, JSON.stringify(list.slice(0, 20)));
  } catch { /* ignore */ }
}
