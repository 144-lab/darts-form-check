import { useEffect, useRef, useState } from 'react';
import { analyze, type AnalysisResult } from '../engine/analyze';
import { detectAngle } from '../engine/angleDetect';
import { estimateRoll } from '../engine/cameraRoll';
import { ROI_PRESETS, resizeRoi, roiInVideoSpace, type Roi, type RoiHandle } from '../engine/roi';
import type { CameraAngle, DisplayMode, FrameSample, PhaseTimes } from '../engine/types';
import { sampleContentBoxMulti, scanVideo } from '../inference/scan';
import { cropAspect, FULL_BOX, stageGeometry } from '../engine/zoom';
import { adjustTrimEnd, scrubSecondsPerWidth, slideTrim, TRIM_DEFAULT_SEC } from '../engine/trim';
import { playAction, shouldStopAtEnd } from '../engine/playback';
import { appendHistory, loadSettings, saveSettings, type Settings } from '../storage/store';
import { deleteRecent, getRecent, listRecent, saveRecent } from '../storage/videos';

const PHASE_LABELS: [keyof PhaseTimes, string][] = [
  ['setup', '構え'], ['takeback', 'テイクバック最深点'], ['release', 'リリース'], ['follow', 'フォロースルー終了'],
];
const ANGLE_LABELS: Record<CameraAngle, string> = { front: '正面', side: '横', back: '背面' };
const fmt = (v: number | null | undefined, unit = '') =>
  v == null || Number.isNaN(v) ? '計測不可' : `${v >= 0 && unit === '°' ? '+' : ''}${v.toFixed(1)}${unit}`;

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [trim, setTrim] = useState<[number, number]>([0, 0]);
  const [manualRoi, setManualRoi] = useState<Roi | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [frames, setFrames] = useState<FrameSample[]>([]);
  const [angle, setAngle] = useState<CameraAngle>('front');
  const [angleConfidence, setAngleConfidence] = useState<number | null>(null);
  const [needAngleChoice, setNeedAngleChoice] = useState(false);
  const [rollAuto, setRollAuto] = useState(0);
  const [rollManual, setRollManual] = useState(0);
  const [rollWarning, setRollWarning] = useState('');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('absolute');
  const [manualPhases, setManualPhases] = useState<PhaseTimes | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [snapshots, setSnapshots] = useState<Record<string, string>>({});
  const [skeletonOn, setSkeletonOn] = useState(true);
  const [showDetail, setShowDetail] = useState(false);
  const [showAdjust, setShowAdjust] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [activePhase, setActivePhase] = useState<string | null>(null);
  const [zoomRoi, setZoomRoi] = useState(true);
  const [tab, setTab] = useState<'summary'|'phases'|'adjust'>('summary');
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [chipOpen, setChipOpen] = useState(false);
  const [zoom2, setZoom2] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [recent, setRecent] = useState<Awaited<ReturnType<typeof listRecent>>>([]);
  const [videoName, setVideoName] = useState('');
  type Part = 'face' | 'shoulder' | 'elbow' | 'hand';
  const [selectedPart, setSelectedPart] = useState<Part | null>(null);
  const [manualAdj, setManualAdj] = useState<Record<string, {x:number;y:number}>>({});
  const [undoStack, setUndoStack] = useState<Record<string, {x:number;y:number}>[]>([]);
  const manualAdjRef = useRef<Record<string, {x:number;y:number}>>({});
  const [dragGuide, setDragGuide] = useState<{x:number;y:number;label:string} | null>(null);
  const partIdx = (part: Part) => part === 'shoulder' ? (settings.handedness === 'right' ? 12 : 11)
    : part === 'elbow' ? (settings.handedness === 'right' ? 14 : 13) : (settings.handedness === 'right' ? 16 : 15);
  const applyManual = (fr: FrameSample[], adj: Record<string, {x:number;y:number}>) => {
    if (!Object.keys(adj).length) return fr;
    const out = fr.map((f) => ({ ...f, pose: f.pose ? f.pose.map((l) => ({ ...l })) : f.pose,
      eyes: f.eyes ? { ...f.eyes, left: { ...f.eyes.left }, right: { ...f.eyes.right },
        faceLine: f.eyes.faceLine ? { ...f.eyes.faceLine, top: { ...f.eyes.faceLine.top }, bottom: { ...f.eyes.faceLine.bottom } } : undefined } : f.eyes }));
    for (const [key, pt] of Object.entries(adj)) {
      const [ts, part] = key.split(':'); const t = parseFloat(ts);
      let frame = out[0]; for (const f of out) if (Math.abs(f.t - t) < Math.abs(frame.t - t)) frame = f;
      if (!frame) continue;
      if (part === 'faceTop' || part === 'faceBottom') {
        if (frame.eyes?.faceLine) {
          if (part === 'faceTop') frame.eyes.faceLine.top = pt; else frame.eyes.faceLine.bottom = pt;
          const { top, bottom } = frame.eyes.faceLine;
          frame.eyes.faceLine.rollDeg = Math.atan2(bottom.x - top.x, bottom.y - top.y) * 180 / Math.PI;
        }
      } else if (frame.pose) {
        const idx = partIdx(part as Part); frame.pose[idx] = { ...frame.pose[idx], x: pt.x, y: pt.y };
      }
    }
    return out;
  };
  const playerRef = useRef<HTMLDivElement>(null);
  const showVideo = () => playerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const [delegateNote, setDelegateNote] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const cancelRef = useRef({ cancelled: false });
  const dragRef = useRef<{ x: number; y: number; handle: RoiHandle | 'move' } | null>(null);
  const scrubRef = useRef<{ x: number; start: number; width: number } | null>(null);
  const restartingRef = useRef(false);
  const [contentBox, setContentBox] = useState<Roi>({ x0: 0, y0: 0, x1: 1, y1: 1 });
  const [videoSize, setVideoSize] = useState<[number, number]>([16, 9]);

  useEffect(() => { saveSettings(settings); }, [settings]);
  useEffect(() => { void listRecent().then(setRecent); }, []);
  useEffect(() => () => { if (videoUrl) URL.revokeObjectURL(videoUrl); }, [videoUrl]);

  const recompute = (
    fr: FrameSample[], ang: CameraAngle, roll: number, mode: DisplayMode,
    phases: PhaseTimes | null,
    adj: Record<string, {x:number;y:number}> = manualAdj,
  ) => {
    if (!fr.length) return;
    const r = analyze(applyManual(fr, adj), {
      handedness: settings.handedness, angle: ang, videoKind: settings.videoKind,
      rollDeg: roll, displayMode: mode, phases: phases ?? undefined,
    });
    setResult(r);
    void captureSnapshots(r.phases);
  };

  const captureSnapshots = async (phases: PhaseTimes) => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    const crop = roiBox;
    const cw = Math.max(2, (crop.x1 - crop.x0) * video.videoWidth);
    const ch = Math.max(2, (crop.y1 - crop.y0) * video.videoHeight);
    const scale = Math.min(1, 480 / cw);
    canvas.width = Math.round(cw * scale);
    canvas.height = Math.round(ch * scale);
    const ctx = canvas.getContext('2d')!;
    const out: Record<string, string> = {};
    const prevTime = video.currentTime;
    for (const [key] of PHASE_LABELS) {
      await new Promise<void>((resolve) => {
        const on = () => { video.removeEventListener('seeked', on); resolve(); };
        video.addEventListener('seeked', on);
        setTimeout(resolve, 800);
        video.currentTime = phases[key] as number;
      });
      ctx.drawImage(video, crop.x0 * video.videoWidth, crop.y0 * video.videoHeight, cw, ch, 0, 0, canvas.width, canvas.height);
      out[key] = canvas.toDataURL('image/jpeg', 0.8);
    }
    video.currentTime = prevTime;
    canvas.width = 0;
    setSnapshots(out);
  };

  const pendingFileRef = useRef<File | null>(null);
  const onFile = (file: File) => {
    pendingFileRef.current = file; setVideoName(file.name); setChipOpen(false);
    setError('');
    if (/\.mov$/i.test(file.name) || file.type === 'video/quicktime') {
      const probe = document.createElement('video');
      if (!probe.canPlayType('video/mp4; codecs="hvc1"') && !probe.canPlayType(file.type)) {
        setError('この動画形式（HEVC等）はこのブラウザで再生できない可能性があります。MP4（H.264）へ変換してからお試しください。');
      }
    }
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(URL.createObjectURL(file));
    setResult(null); setSettingsOpen(true); setFrames([]); setManualPhases(null); setSnapshots({}); setManualRoi(null);
    setContentBox({ x0: 0, y0: 0, x1: 1, y1: 1 });
  };

  const runAnalysis = async () => {
    const video = videoRef.current;
    if (!video || !videoUrl) return;
    setError(''); setProgress(0); cancelRef.current = { cancelled: false };
    const preset = ROI_PRESETS.find((p) => p.id === settings.roiPresetId) ?? ROI_PRESETS[0];
    const wantFace = settings.videoKind === 'dartslive' || settings.angleChoice === 'front' || settings.angleChoice === 'auto';
    try {
      const scan = await scanVideo(video, {
        startSec: trim[0], endSec: trim[1], roiPreset: preset.roi,
        manualRoi, useFace: wantFace, accuracy: settings.accuracy,
        onProgress: setProgress, signal: cancelRef.current,
      });
      setFrames(scan.frames);
      setDelegateNote(`モデル: ${scan.modelUsed ?? 'full'}${scan.delegate === 'CPU' ? ' / CPU推論' : ''}`);
      let ang: CameraAngle;
      if (settings.videoKind === 'dartslive') { ang = 'front'; setAngleConfidence(1); setNeedAngleChoice(false); }
      else if (settings.angleChoice !== 'auto') { ang = settings.angleChoice; setAngleConfidence(1); setNeedAngleChoice(false); }
      else {
        const det = detectAngle(scan.frames);
        ang = det.angle; setAngleConfidence(det.confidence);
        setNeedAngleChoice(det.confidence < 0.6);
      }
      setAngle(ang);
      // Camera roll: DARTSLIVE = 0 fixed; normal = conservative auto estimate.
      let auto = 0; setRollWarning('');
      if (settings.videoKind === 'normal') {
        const est = await estimateRollFromVideo(video, trim[0]);
        auto = est.rollDeg;
        if (est.warning) setRollWarning(est.warning);
      }
      setRollAuto(auto);
      recompute(scan.frames, ang, auto + rollManual, displayMode, null);
      setSettingsOpen(false); setTab('summary');
      appendHistory({
        at: new Date().toISOString(), angle: ang, eyeRangeDeg: null,
        summary: `${ANGLE_LABELS[ang]}解析`,
      });
    } catch (e) {
      setError(`解析に失敗しました: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setProgress(null);
    }
  };

  const estimateRollFromVideo = async (video: HTMLVideoElement, t: number) => {
    await new Promise<void>((resolve) => {
      const on = () => { video.removeEventListener('seeked', on); resolve(); };
      video.addEventListener('seeked', on); setTimeout(resolve, 800);
      video.currentTime = t;
    });
    const w = 240, h = Math.max(2, Math.round((240 * video.videoHeight) / video.videoWidth));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(video, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray: number[] = [];
    for (let i = 0; i < data.length; i += 4) gray.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    canvas.width = 0;
    return estimateRoll(gray, w, h);
  };

  // Overlay skeleton drawing synced to playback.
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const video = videoRef.current, canvas = overlayRef.current;
      if (!video || !canvas || !result) return;
      const rect = video.getBoundingClientRect();
      if (canvas.width !== Math.round(rect.width) || canvas.height !== Math.round(rect.height)) { canvas.width = Math.round(rect.width); canvas.height = Math.round(rect.height); }
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!skeletonOn) return;
      const t = video.currentTime;
      const fr = result.frames.filter((f) => f.pose && !f.excluded);
      if (!fr.length) return;
      let frame = fr[0];
      for (const f of fr) if (Math.abs(f.t - t) < Math.abs(frame.t - t)) frame = f;
      // Interpolate landmarks between bracketing samples so the skeleton
      // tracks playback instead of stepping at the scan rate.
      const after = fr.find((f) => f.t >= t);
      const before = [...fr].reverse().find((f) => f.t <= t);
      let p = frame.pose!;
      if (before?.pose && after?.pose && after.t > before.t) {
        const a = Math.max(0, Math.min(1, (t - before.t) / (after.t - before.t)));
        p = before.pose.map((lm, i) => ({
          x: lm.x + (after.pose![i].x - lm.x) * a,
          y: lm.y + (after.pose![i].y - lm.y) * a,
        }));
      }
      const throwBones: [number, number][] = settings.handedness === 'right' ? [[12, 14], [14, 16]] : [[11, 13], [13, 15]];
      const bones: [number, number][] = selectedPart ? [] : [[11, 12], [11, 23], [12, 24], [23, 24], ...throwBones];
      ctx.strokeStyle = '#2DD4BF'; ctx.lineWidth = 2;
      for (const [a, b] of bones) {
        ctx.beginPath();
        ctx.moveTo(p[a].x * canvas.width, p[a].y * canvas.height);
        ctx.lineTo(p[b].x * canvas.width, p[b].y * canvas.height);
        ctx.stroke();
      }
      // Clear joint dots on the throwing arm + eyes for visual verification.
      const throwSide = settings.handedness === 'right' ? [12, 14, 16] : [11, 13, 15];
      const dot = (x: number, y: number, r: number, fill: string) => {
        ctx.beginPath(); ctx.arc(x * canvas.width, y * canvas.height, r, 0, Math.PI * 2);
        ctx.fillStyle = fill; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#081217'; ctx.stroke();
      };
      // Single point per part: when a part is selected its draggable handle
      // (same zoomStage coordinates) is the point; canvas skips it.
      if (!selectedPart) {
        for (const i of throwSide) dot(p[i].x, p[i].y, 5, '#ffffff');
        if (!frame.eyes?.faceLine) { dot(p[2].x, p[2].y, 3.5, '#67E8F9'); dot(p[5].x, p[5].y, 3.5, '#67E8F9'); }
      }
      if (frame.eyes && (!selectedPart || selectedPart === 'face')) {
        if (frame.eyes.faceLine) {
          const { top, bottom } = frame.eyes.faceLine;
          ctx.strokeStyle = '#67E8F9'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(top.x * canvas.width, top.y * canvas.height);
          ctx.lineTo(bottom.x * canvas.width, bottom.y * canvas.height); ctx.stroke();
          if (!selectedPart) { dot(top.x, top.y, 3.5, '#67E8F9'); dot(bottom.x, bottom.y, 3.5, '#67E8F9'); }
        }
        dot(frame.eyes.left.x, frame.eyes.left.y, 3, '#2DD4BF');
        dot(frame.eyes.right.x, frame.eyes.right.y, 3, '#2DD4BF');
        ctx.strokeStyle = '#67E8F9';
        ctx.beginPath();
        ctx.moveTo(frame.eyes.left.x * canvas.width, frame.eyes.left.y * canvas.height);
        ctx.lineTo(frame.eyes.right.x * canvas.width, frame.eyes.right.y * canvas.height);
        ctx.stroke();
        ctx.setLineDash([4, 4]); ctx.strokeStyle = '#ffffff88';
        ctx.beginPath();
        ctx.moveTo(0, frame.eyes.left.y * canvas.height);
        ctx.lineTo(canvas.width, frame.eyes.left.y * canvas.height);
        ctx.stroke(); ctx.setLineDash([]);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [result, skeletonOn, settings.handedness, selectedPart]);

  const adjustPhase = (key: keyof PhaseTimes, delta: number | 'current') => {
    if (!result) return;
    const base = manualPhases ?? result.phases;
    const next = { ...base };
    if (delta === 'current') next[key] = Math.max(trim[0], Math.min(trim[1], videoRef.current?.currentTime ?? (base[key] as number)));
    else next[key] = Math.max(trim[0], Math.min(trim[1], (base[key] as number) + delta));
    setManualPhases(next);
    recompute(frames, angle, rollAuto + rollManual, displayMode, next);
    if (videoRef.current) videoRef.current.currentTime = next[key] as number;
  };

  const presetRoi = ROI_PRESETS.find((p) => p.id === settings.roiPresetId)?.roi ?? ROI_PRESETS[0].roi;
  // Presets are defined in black-bar-stripped space; display them inside the
  // detected content rect so portrait letterboxed videos get a strip-sized box.
  const roiBox = manualRoi ?? roiInVideoSpace(presetRoi, contentBox);

  // Zoom: pre-analysis shows content (black bars hidden); post-analysis
  // defaults to ROI crop, toggleable to full video.
  const zoomBox = (() => { const cx = (roiBox.x0 + roiBox.x1) / 2, cy = (roiBox.y0 + roiBox.y1) / 2;
    const w = (contentBox.x1 - contentBox.x0) / 2, h = (contentBox.y1 - contentBox.y0) / 2;
    const x0 = Math.max(contentBox.x0, Math.min(contentBox.x1 - w, cx - w / 2));
    const y0 = Math.max(contentBox.y0, Math.min(contentBox.y1 - h, cy - h / 2));
    return { x0, y0, x1: x0 + w, y1: y0 + h }; })();
  const viewBox = result ? (zoomRoi ? roiBox : FULL_BOX) : (zoom2 ? zoomBox : contentBox);
  const viewAspect = cropAspect(viewBox, videoSize[0], videoSize[1]);
  const stage = stageGeometry(viewBox);

  const seekPreview = (t: number) => {
    const v = videoRef.current;
    if (v && Math.abs(v.currentTime - t) > 0.03) v.currentTime = t;
  };
  const applyStart = (start: number, width = trim[1] - trim[0]) => {
    const next = slideTrim(start, width, duration);
    setTrim(next); seekPreview(next[0]);
  };

  const clampSeek = (t: number) => {
    const v = videoRef.current; if (!v) return;
    v.currentTime = Math.max(trim[0], Math.min(trim[1], t));
  };
  const togglePlay = async () => {
    const v = videoRef.current; if (!v) return;
    const action = playAction(v.paused, v.currentTime, trim[0], trim[1]);
    if (action === 'pause') { v.pause(); return; }
    try {
      if (action === 'restart') {
        restartingRef.current = true;
        await new Promise<void>((resolve) => {
          const done = () => { v.removeEventListener('seeked', done); resolve(); };
          v.addEventListener('seeked', done);
          v.currentTime = trim[0];
          setTimeout(done, 800);
        });
      }
      await v.play();
    } catch { /* play interrupted; next tap retries from actual paused state */ }
    finally { restartingRef.current = false; }
  };
  const seekPhase = (key: keyof PhaseTimes) => {
    if (!result) return;
    setActivePhase(key);
    if (videoRef.current) { videoRef.current.pause(); clampSeek(result.phases[key] as number); }
  };
  const player = (
    <div ref={playerRef} className={`playerWrap${result ? " resultMode" : ""}`} style={{ aspectRatio: `${viewAspect}`,
        width: result ? `min(100%, calc(40vh * ${viewAspect}))` : '100%' }}>
      <div className="zoomStage" style={{ width: `${stage.widthPct}%`, height: `${stage.heightPct}%`,
        left: `${stage.leftPct}%`, top: `${stage.topPct}%` }}>
        <video ref={videoRef} src={videoUrl ?? undefined} playsInline muted preload="metadata"
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => { const v = e.currentTarget; setCurTime(v.currentTime);
            if (result && shouldStopAtEnd(v.currentTime, trim[1], v.seeking, restartingRef.current)) { v.pause(); } }} onLoadedMetadata={(e) => {
            const v = e.currentTarget; if (result) return; const d = v.duration;
            setDuration(d); setTrim([0, Math.min(d, TRIM_DEFAULT_SEC)]);
            if (v.videoWidth) setVideoSize([v.videoWidth, v.videoHeight]);
            void sampleContentBoxMulti(v, 0, Math.min(d, TRIM_DEFAULT_SEC)).then(setContentBox);
            const pf = pendingFileRef.current;
            if (pf) { pendingFileRef.current = null;
              try { const c = document.createElement('canvas'); c.width = 160;
                c.height = Math.max(2, Math.round(160 * v.videoHeight / Math.max(1, v.videoWidth)));
                c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
                void saveRecent({ id: `${pf.name}-${pf.size}-${pf.lastModified}`, name: pf.name,
                  duration: d, thumb: c.toDataURL('image/jpeg', 0.7), at: Date.now(), blob: pf })
                  .then(() => listRecent().then(setRecent));
              } catch { /* history is best-effort */ } }
          }} />
        <canvas ref={overlayRef} className="overlay" />
        {!result && (
          <div className="roiBox" style={{ left: `${roiBox.x0 * 100}%`, top: `${roiBox.y0 * 100}%`,
              width: `${(roiBox.x1 - roiBox.x0) * 100}%`, height: `${(roiBox.y1 - roiBox.y0) * 100}%` }}
            onPointerDown={(e) => { const handle = (e.target as HTMLElement).dataset.handle as RoiHandle | undefined;
              dragRef.current = { x: e.clientX, y: e.clientY, handle: handle ?? 'move' };
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { if (!dragRef.current) return;
              const parent = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
              const dx = (e.clientX - dragRef.current.x) / parent.width;
              const dy = (e.clientY - dragRef.current.y) / parent.height;
              const handle = dragRef.current.handle;
              dragRef.current = { x: e.clientX, y: e.clientY, handle };
              const cur = manualRoi ?? roiBox;
              if (handle === 'move') { const w = cur.x1 - cur.x0, h = cur.y1 - cur.y0;
                const x0 = Math.max(0, Math.min(1 - w, cur.x0 + dx));
                const y0 = Math.max(0, Math.min(1 - h, cur.y0 + dy));
                setManualRoi({ x0, y0, x1: x0 + w, y1: y0 + h });
              } else setManualRoi(resizeRoi(cur, handle, dx, dy)); }}
            onPointerUp={() => { dragRef.current = null; }} onPointerCancel={() => { dragRef.current = null; }}>
            {(['nw','n','ne','e','se','s','sw','w'] as RoiHandle[]).map((h) => (
              <span key={h} className={`roiHandle handle-${h}`} data-handle={h} />))}
          </div>)}
        {!result && (
          <div className="scrubLayer"
            onPointerDown={(e) => { scrubRef.current = { x: e.clientX, start: trim[0], width: trim[1] - trim[0] };
              videoRef.current?.pause(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { const sc = scrubRef.current; if (!sc) return;
              const w = (e.currentTarget as HTMLElement).getBoundingClientRect().width;
              applyStart(sc.start + ((e.clientX - sc.x) / w) * scrubSecondsPerWidth(duration), sc.width); }}
            onPointerUp={() => { scrubRef.current = null; }} onPointerCancel={() => { scrubRef.current = null; }} />)}
      
{result && selectedPart && skeletonOn && (() => {
        const fr = result.frames.filter((f) => f.pose && !f.excluded);
        if (!fr.length) return null;
        let frame = fr[0]; for (const f of fr) if (Math.abs(f.t - curTime) < Math.abs(frame.t - curTime)) frame = f;
        const label = { face: '顔', shoulder: '肩', elbow: '肘', hand: '手' }[selectedPart];
        const points: { key: string; pt: {x:number;y:number} }[] = selectedPart === 'face'
          ? (frame.eyes?.faceLine ? [
              { key: 'faceTop', pt: frame.eyes.faceLine.top },
              { key: 'faceBottom', pt: frame.eyes.faceLine.bottom }] : [])
          : [{ key: selectedPart, pt: frame.pose![partIdx(selectedPart)] }];
        return points.map(({ key, pt }) => (
          <span key={key} className="dotHandle" style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
            onPointerDown={(e) => { setUndoStack((u) => [...u.slice(-19), manualAdj]);
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { if (!(e.buttons & 1)) return;
              const r = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
              const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
              const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
              setDragGuide({ x: nx, y: ny, label });
              const nextAdj = { ...manualAdjRef.current, [`${frame.t.toFixed(3)}:${key}`]: { x: nx, y: ny } }; manualAdjRef.current = nextAdj; setManualAdj(nextAdj); }}
            onPointerUp={() => { setDragGuide(null);
              recompute(frames, angle, rollAuto + rollManual, displayMode, manualPhases, manualAdjRef.current); }}
            onPointerCancel={() => setDragGuide(null)} />));
      })()}
      {dragGuide && <span className="dragGuide" style={{ left: `${dragGuide.x * 100}%`, top: `${dragGuide.y * 100}%` }}>＋{dragGuide.label}</span>}
      </div>
      {result && (
        <div className="chipRow">
          <button className={`chip${zoomRoi ? ' on' : ''}`} onClick={() => setZoomRoi(!zoomRoi)}>{zoomRoi ? '枠内拡大' : '全体'}</button>
          <button className={`chip${skeletonOn ? ' on' : ''}`} onClick={() => setSkeletonOn(!skeletonOn)}>骨格 {skeletonOn ? 'ON' : 'OFF'}</button>
        </div>)}
      {result && (
        <div className="partRail">
          {([['face','顔'],['shoulder','肩'],['elbow','肘'],['hand','手']] as const).map(([part,label]) => (
            <button key={part} className={selectedPart === part ? 'active' : ''}
              onClick={() => setSelectedPart(selectedPart === part ? null : part)}>{label}</button>))}
          <button disabled={!undoStack.length} onClick={() => {
            const prev = undoStack[undoStack.length - 1]; if (!prev) return;
            setUndoStack(undoStack.slice(0, -1)); manualAdjRef.current = prev; setManualAdj(prev);
            recompute(frames, angle, rollAuto + rollManual, displayMode, manualPhases, prev); }}>戻る</button>
          <button disabled={!selectedPart} onClick={() => {
            const fr = result.frames.filter((f) => f.pose && !f.excluded); if (!fr.length || !selectedPart) return;
            let frame = fr[0]; for (const f of fr) if (Math.abs(f.t - curTime) < Math.abs(frame.t - curTime)) frame = f;
            const next = { ...manualAdj };
            for (const k of Object.keys(next)) if (k.startsWith(`${frame.t.toFixed(3)}:`)) delete next[k];
            setUndoStack((u) => [...u, manualAdj]); manualAdjRef.current = next; setManualAdj(next);
            recompute(frames, angle, rollAuto + rollManual, displayMode, manualPhases, next); }}>自動</button>
        </div>)}
    </div>
  );

  return (
    <main className="app">
      <header><h1>DARTS FORM CHECK</h1><p>動画は端末内でのみ解析され、外部送信されません。</p></header>

      {videoUrl && !result && !chipOpen && (
        <button className="chipBar" onClick={() => setChipOpen(true)}>
          <span>{settings.handedness === 'right' ? '右利き' : '左利き'}</span>
          <span>{settings.videoKind === 'dartslive' ? 'DARTSLIVE' : '通常撮影'}</span>
          <span>{settings.angleChoice === 'auto' ? '自動判定' : ANGLE_LABELS[settings.angleChoice]}</span>
          <span className="chipName">{videoName}</span><span>設定 ▾</span>
        </button>)}
      {(!videoUrl || chipOpen) && !result && (
      <section className="card">
        <div className="row">
          <label>利き手<select value={settings.handedness} onChange={(e) => setSettings({ ...settings, handedness: e.target.value as Settings['handedness'] })}>
              <option value="right">右</option><option value="left">左</option></select></label>
          <label>動画種別<select value={settings.videoKind} onChange={(e) => setSettings({ ...settings, videoKind: e.target.value as Settings['videoKind'] })}>
              <option value="dartslive">DARTSLIVE配信</option><option value="normal">通常撮影</option></select></label>
          <label>カメラアングル<select value={settings.angleChoice} onChange={(e) => setSettings({ ...settings, angleChoice: e.target.value as Settings['angleChoice'] })}>
              <option value="auto">自動判定</option><option value="front">正面</option>
              <option value="side">横</option><option value="back">背面</option></select></label>
          <label>精度<select value={settings.accuracy} onChange={(e) => setSettings({ ...settings, accuracy: e.target.value as Settings['accuracy'] })}>
              <option value="full">標準(full)</option><option value="heavy">高精度(heavy・初回30MB取得)</option></select></label>
          {videoUrl && <button onClick={() => setChipOpen(false)}>閉じる</button>}
        </div>
        <label className="upload">動画を選択
          <input type="file" accept="video/*" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} /></label>
        <p className="hint">ドライブの動画：選択画面の「⋮」→「参照」→「ドライブ」</p>
        {recent.length > 0 && (<div className="recentList"><h2>最近の動画</h2>
          {recent.map((r) => (
            <div key={r.id} className="recentItem">
              <button className="recentMain" onClick={() => { void getRecent(r.id).then((v) => {
                if (v) onFile(new File([v.blob], v.name, { type: v.blob.type })); }); }}>
                {r.thumb && <img src={r.thumb} alt="" />}
                <span className="recentName">{r.name}</span><span>{r.duration.toFixed(0)}s</span>
              </button>
              <button aria-label="削除" onClick={() => { void deleteRecent(r.id).then(() => listRecent().then(setRecent)); }}>×</button>
            </div>))}
        </div>)}
        {error && <p className="error">{error}</p>}
      </section>)}

      {videoUrl && !result && (
        <section className="card panelCard">
          {player}
          <div className="ctlGrid">
            <div className="ctlRow1">
              <button aria-label={playing ? '一時停止' : '再生'} onClick={() => { const v = videoRef.current; if (!v) return; if (!v.paused) v.pause(); else void v.play().catch(()=>{}); }}>
                {playing
                  ? <svg width="14" height="14" viewBox="0 0 16 16"><rect x="2.5" y="2" width="4" height="12" rx="1" fill="#2DD4BF"/><rect x="9.5" y="2" width="4" height="12" rx="1" fill="#2DD4BF"/></svg>
                  : <svg width="14" height="14" viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z" fill="#2DD4BF"/></svg>}
              </button>
              <button onClick={() => { const v = videoRef.current; if (v) { v.pause(); v.currentTime = Math.max(0, v.currentTime - 0.033); } }}>-1f</button>
              <button onClick={() => { const v = videoRef.current; if (v) { v.pause(); v.currentTime = Math.min(duration, v.currentTime + 0.033); } }}>+1f</button>
              <span className="curTime">{curTime.toFixed(1)}s</span>
              <button className={zoom2 ? 'active' : ''} onClick={() => setZoom2(!zoom2)}>{zoom2 ? '2x' : '1x'}</button>
            </div>
            <input className="seekBar" type="range" min={0} max={Math.max(duration, 0.1)} step={0.05} value={curTime}
              style={{ background: duration ? `linear-gradient(90deg,#2b3644 ${(trim[0]/duration)*100}%,#2DD4BF ${(trim[0]/duration)*100}%,#2DD4BF ${(trim[1]/duration)*100}%,#2b3644 ${(trim[1]/duration)*100}%)` : undefined }}
              onChange={(e) => { const v = videoRef.current; const t = +e.target.value; setCurTime(t); if (v) { v.pause(); v.currentTime = t; } }} />
            <div className="ctlRow3">
              <button onClick={() => { const v = videoRef.current; if (v) applyStart(v.currentTime); }}>開始 {trim[0].toFixed(1)}s</button>
              <button onClick={() => { const v = videoRef.current; if (v) setTrim(adjustTrimEnd(trim[0], v.currentTime, duration)); }}>終了 {trim[1].toFixed(1)}s</button>
            </div>
            <div className="ctlRowRoi">
              <label>ROI<select value={settings.roiPresetId}
                  onChange={(e) => { setSettings({ ...settings, roiPresetId: e.target.value }); setManualRoi(null); }}>
                  {ROI_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
              <button onClick={() => setManualRoi(null)} disabled={!manualRoi}>枠リセット</button>
            </div>
            {progress == null
              ? <button className="primary analyzeBtn" onClick={runAnalysis}>解析を実行（区間{(trim[1]-trim[0]).toFixed(1)}s）</button>
              : <div className="row"><progress value={progress} max={100} /><span>{progress}%</span>
                <button onClick={() => { cancelRef.current.cancelled = true; }}>キャンセル</button></div>}
          </div>
          <p className="hint">枠外スワイプ：開始時刻（終了も連動）／枠内：枠調整／再生して止めた位置で開始・終了ボタン</p>
          {error && <p className="error">{error}</p>}
        </section>)}

      {videoUrl && result && settingsOpen && (
        <section className="card">
          <p className="hint">区間 {trim[0].toFixed(1)}s〜{trim[1].toFixed(1)}s。変更後は再解析してください。</p>
          {duration > 15 && (
            <div className="trim">
              <label>開始 {trim[0].toFixed(1)}s<input type="range" min={0} max={duration} step={0.1} value={trim[0]}
                  onChange={(e) => applyStart(+e.target.value)} /></label>
              <label>終了 {trim[1].toFixed(1)}s<input type="range" min={0} max={duration} step={0.1} value={trim[1]}
                  onChange={(e) => setTrim(adjustTrimEnd(trim[0], +e.target.value, duration))} /></label>
            </div>)}
          <div className="row">
            <button className="primary" onClick={runAnalysis}>再解析する</button>
            <button onClick={() => setSettingsOpen(false)}>閉じる</button>
          </div>
          {progress != null && <div className="row"><progress value={progress} max={100} /><span>{progress}%</span></div>}
        </section>)}

      {result && (
        <>
        <div className="stickyViewer">
          <div className="viewerTop">
            <span>区間 {trim[0].toFixed(1)}s〜{trim[1].toFixed(1)}s</span>
            <button onClick={() => { setResult(null); setSettingsOpen(true); setChipOpen(false); }}>区間変更</button>
          </div>
          {player}
          <div className="controlBar">
            <button aria-label={playing ? '一時停止' : '再生'} onClick={togglePlay}>
              {playing
                ? <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2" width="4" height="12" rx="1" fill="#2DD4BF"/><rect x="9.5" y="2" width="4" height="12" rx="1" fill="#2DD4BF"/></svg>
                : <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z" fill="#2DD4BF"/></svg>}
            </button>
            <button onClick={() => { videoRef.current?.pause(); clampSeek((videoRef.current?.currentTime ?? trim[0]) - 0.033); }}>−1コマ</button>
            <button onClick={() => { videoRef.current?.pause(); clampSeek((videoRef.current?.currentTime ?? trim[0]) + 0.033); }}>+1コマ</button>
            <div className="segment">
              {[0.25, 0.5, 1].map((s) => (
                <button key={s} className={speed === s ? 'active' : ''} onClick={() => { setSpeed(s); if (videoRef.current) videoRef.current.playbackRate = s; }}>{s}x</button>))}
            </div>
          </div>
        </div>

        <nav className="tabs">
          {([['summary', 'サマリー'], ['phases', '4局面'], ['adjust', '調整']] as const).map(([id, label]) => (
            <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>))}
        </nav>

        <section className="card">
          {tab === 'summary' && (<>
            <div className="row"><strong>{ANGLE_LABELS[angle]}</strong>
              {angleConfidence != null && <span>確信度 {Math.round(angleConfidence * 100)}%</span>}
              <span>基準: {result.reference?.label ?? '—'}</span></div>
            {angle === 'front' && result.eyeTilt && (
              <div className="eyeCard"><h2>両目の傾き {result.eyeTilt.estimate && <span className="badge">目安</span>}</h2>
                <div className="statGrid">
                  <div><span>構え</span><strong>{fmt(result.eyeTilt.phaseValues.setup, '°')}</strong></div>
                  <div><span>最深点</span><strong>{fmt(result.eyeTilt.phaseValues.takeback, '°')}</strong></div>
                  <div><span>リリース</span><strong>{fmt(result.eyeTilt.phaseValues.release, '°')}</strong></div>
                  <div><span>変化幅</span><strong>{fmt(result.eyeTilt.rangeDeg, '°')}</strong></div>
                </div>
                {Object.entries(result.eyeTilt.phaseOccluded).some(([, v]) => v) &&
                  <p className="warn">遮蔽区間あり（目安）</p>}
              </div>)}
            <h2>要点サマリー</h2>
            <h3>安定している良い点</h3>
            <ul>{result.feedback.good.map((g) => <li key={g}>{g}</li>)}</ul>
            <h3>改善のヒント</h3>
            <ul>{result.feedback.improve.map((g) => <li key={g}>{g}</li>)}</ul>
            <button onClick={() => setShowDetail(!showDetail)}>もっと詳しく見る</button>
            {showDetail && (
              <table className="metrics"><tbody>
                {result.metrics.map((m) => (
                  <tr key={m.id} className={result.feedback.highlightIds.includes(m.id) ? 'highlight' : ''}>
                    <td>{m.label}{m.estimate && <span className="badge">目安</span>}</td>
                    <td>{fmt(m.value, m.unit)}{m.note ? `（${m.note}）` : ''}</td></tr>))}
              </tbody></table>)}
          </>)}

          {tab === 'phases' && (<>
            <p className="hint">再生・コマ送りで止めたフレームを1タップ確定。右の部位ボタンで1部位だけ表示してドラッグ調整（数値にも反映）。</p>
            <div className="assignRow">
              {([['setup','構え'],['takeback','最深点'],['release','リリース'],['follow','フォロー']] as [keyof PhaseTimes,string][]).map(([key,label]) => (
                <button key={key} className={activePhase === key ? 'active' : ''}
                  onClick={() => { setActivePhase(key); adjustPhase(key, 'current'); }}>{label}にする</button>))}
            </div>
            <div className="snapGrid">
              {PHASE_LABELS.map(([key, label]) => (
                <figure key={key} className={activePhase === key ? 'activePhase' : ''}>
                  <button className="snapButton" onClick={() => seekPhase(key)}>
                    {snapshots[key] ? <img src={snapshots[key]} alt={label} /> : <div className="snapEmpty" />}
                  </button>
                  <figcaption>{label} {(result.phases[key] as number).toFixed(2)}s</figcaption>
                </figure>))}
            </div></>)}

          {tab === 'adjust' && (<>
            {needAngleChoice && <p className="warn">アングルの確信度が低めです。撮影方向を選んでください。</p>}
            <div className="row">
              {(['front', 'side', 'back'] as CameraAngle[]).map((a) => (
                <button key={a} className={a === angle ? 'active' : ''}
                  onClick={() => { setAngle(a); setNeedAngleChoice(false); recompute(frames, a, rollAuto + rollManual, displayMode, manualPhases); }}>
                  {ANGLE_LABELS[a]}</button>))}
              <label>表示<select value={displayMode} onChange={(e) => {
                  const m = e.target.value as DisplayMode; setDisplayMode(m);
                  recompute(frames, angle, rollAuto + rollManual, m, manualPhases); }}>
                  <option value="absolute">画面絶対基準</option>
                  <option value="relative">構え時0°基準（相対変化）</option></select></label>
            </div>
            <label className="toggleRow">骨格表示
              <button role="switch" aria-checked={skeletonOn} className={`toggle${skeletonOn ? ' on' : ''}`}
                onClick={() => setSkeletonOn(!skeletonOn)}><span /></button></label>
            <label className="trimLabel">カメラ傾き手動調整 {rollManual.toFixed(1)}°
              {settings.videoKind === 'dartslive' ? '（DARTSLIVEは0°固定）' : `（自動 ${rollAuto.toFixed(1)}°）`}
              <input type="range" min={-5} max={5} step={0.1} value={rollManual}
                onChange={(e) => { const v = +e.target.value; setRollManual(v);
                  recompute(frames, angle, rollAuto + v, displayMode, manualPhases); }} /></label>
            {rollWarning && <p className="warn">{rollWarning}</p>}
            {delegateNote && <p className="hint">{delegateNote}</p>}
            {result.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
            {result.phases.confidence < 0.55 && <p className="badge">局面検出の確信度が低めです</p>}
            <div className="row">
              <button aria-expanded={showAdjust} className={showAdjust ? 'active' : ''}
                onClick={() => setShowAdjust(!showAdjust)}>{showAdjust ? '合わせ直しを閉じる' : '局面を合わせ直す'}</button>
              <button onClick={() => setSettingsOpen(true)}>設定を編集／再解析</button>
            </div>
            {showAdjust && (
              <div className="adjust">
                {PHASE_LABELS.map(([key, label]) => (
                  <div key={key} className="row"><span>{label}</span>
                    <button onClick={() => adjustPhase(key, -0.5)}>−0.5s</button>
                    <button onClick={() => adjustPhase(key, -0.033)}>−1コマ</button>
                    <button onClick={() => adjustPhase(key, 0.033)}>+1コマ</button>
                    <button onClick={() => adjustPhase(key, 0.5)}>+0.5s</button>
                    <button onClick={() => adjustPhase(key, 'current')}>今の場面にする</button>
                  </div>))}
                <button onClick={() => { setManualPhases(null); recompute(frames, angle, rollAuto + rollManual, displayMode, null); }}>自動に戻す</button>
              </div>)}
          </>)}
        </section>
        </>)}
    </main>
  );
}
