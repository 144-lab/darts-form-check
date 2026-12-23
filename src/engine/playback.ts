export type PlayAction = 'pause' | 'restart' | 'play';
export function playAction(paused: boolean, currentTime: number, start: number, end: number): PlayAction {
  if (!paused) return 'pause';
  if (currentTime >= end - 0.05 || currentTime < start) return 'restart';
  return 'play';
}
export function shouldStopAtEnd(currentTime: number, end: number, seeking: boolean, restarting: boolean): boolean {
  return !seeking && !restarting && currentTime >= end;
}
