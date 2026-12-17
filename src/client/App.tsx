import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import JSZip from 'jszip';
import { computeColorStats, computeImageStats, exportCube } from '../shared/engine';
import { sanitizeCategory, sanitizeParams } from '../shared/params';
import { PRESETS } from '../shared/presets';
import { MAX_BATCH, type AnalyzeResponse, type GradeParams, type ProviderInfo, type ReferenceMatch } from '../shared/types';
import { BackgroundPanel } from './components/BackgroundPanel';
import { Editor } from './components/Editor';
import { EmptyState } from './components/EmptyState';
import { PhotoCard } from './components/PhotoCard';
import { ProviderPanel } from './components/ProviderPanel';
import { ReferencePanel } from './components/ReferencePanel';
import { StylePanel } from './components/StylePanel';
import { api, errorMessage } from './lib/api';
import {
  ACCEPT_ATTR,
  PREVIEW_MAX_EDGE,
  base64ToBlob,
  bitmapToPixels,
  blobToBase64,
  FORMATS_LABEL,
  openImage,
  decodeMaskPng,
  downloadBlob,
  exportName,
  isAcceptedFile,
  pixelsToBlob,
  seedFrom,
} from './lib/image';
import { loadSettings, saveSettings, toProviderConfig } from './lib/storage';
import type { AppSettings, BackgroundSpec, BackgroundState, Photo, ReferenceState } from './lib/types';
import { completeOpenRouterLogin, hasPendingOpenRouterLogin } from './lib/openrouter';
import { getPool, runLimited } from './lib/workerPool';

/* ------------------------------------------------------------------ helpers */

let idCounter = 0;
const newId = () => `p${Date.now().toString(36)}${(idCounter++).toString(36)}`;
let orderCounter = 0;

async function createPhoto(file: File, order: number): Promise<Photo> {
  const { bitmap: bmp, source } = await openImage(file);
  let width: number;
  let height: number;
  let preview;
  try {
    width = bmp.width;
    height = bmp.height;
    preview = bitmapToPixels(bmp, PREVIEW_MAX_EDGE);
  } finally {
    bmp.close();
  }
  const jpeg = await pixelsToBlob(preview, 'image/jpeg', 0.86);
  const jpegBase64 = await blobToBase64(jpeg);
  const stats = computeImageStats(preview.data, preview.width, preview.height, 4);
  const id = newId();
  return {
    id,
    order,
    file: source,
    name: file.name,
    width,
    height,
    preview,
    previewUrl: URL.createObjectURL(jpeg),
    jpegBase64,
    stats,
    seed: seedFrom(`${file.name}:${file.size}:${file.lastModified}`),
    status: 'ready',
  };
}

function sourceKeyFor(p: Photo, bg: BackgroundState): string {
  if (bg.mode === 'none' || !p.mask) return 'plain';
  switch (bg.mode) {
    case 'blur':
      return `blur:${bg.blurAmount}`;
    case 'color':
      return `color:${bg.color}`;
    case 'gradient':
      return `grad:${bg.color}:${bg.color2}`;
    case 'image':
      return bg.uploaded ? `img:${bg.uploaded.url}` : 'plain';
    case 'ai':
      return bg.generated ? `ai:${bg.generated.url}` : 'plain';
  }
}

function bgSpecFor(p: Photo, bg: BackgroundState): BackgroundSpec | undefined {
  if (bg.mode === 'none' || !p.mask || sourceKeyFor(p, bg) === 'plain') return undefined;
  return {
    mode: bg.mode,
    color: bg.color,
    color2: bg.color2,
    blurAmount: bg.blurAmount,
    image: bg.mode === 'image' ? bg.uploaded?.blob : bg.mode === 'ai' ? bg.generated?.blob : undefined,
    mask: p.mask,
  };
}

function refMatchOf(r: ReferenceState | null): ReferenceMatch | undefined {
  return r ? { stats: r.stats, strength: r.strength } : undefined;
}

function sigOf(p: Photo, bg: BackgroundState, ref: ReferenceState | null): string {
  if (!p.look) return '';
  return `${JSON.stringify(p.look.params)}|${ref ? `${ref.url}:${ref.strength}` : '-'}|${sourceKeyFor(p, bg)}`;
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'edify-look';
}

function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** Simple async semaphore. */
function limiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= n) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}
const segmentLimit = limiter(2);

type Job = { stage: 'segmenting' | 'analyzing'; done: number; total: number };
type ExportState = { running: boolean; done: number; total: number; errors: string[] };

const INITIAL_BG: BackgroundState = { mode: 'none', color: '#f2efe9', color2: '#9bb7d4', blurAmount: 45, prompt: '' };

/* ---------------------------------------------------------------------- App */

export function App() {
  const initial = useMemo(() => loadSettings(), []);
  const [settings, setSettings] = useState<AppSettings>(initial.settings);
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [queue, setQueue] = useState<File[]>([]);
  const [importing, setImporting] = useState(0);
  const [limitMsg, setLimitMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [bg, setBg] = useState<BackgroundState>(INITIAL_BG);
  const [reference, setReference] = useState<ReferenceState | null>(null);
  const [refLoading, setRefLoading] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const [grading, setGrading] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [exportState, setExportState] = useState<ExportState | null>(null);
  const [exported, setExported] = useState(false);
  const [downloading, setDownloading] = useState<Set<string>>(new Set());
  const [editorId, setEditorId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const loginPending = useRef(hasPendingOpenRouterLogin());
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const bgRef = useRef(bg);
  bgRef.current = bg;
  const referenceRef = useRef(reference);
  referenceRef.current = reference;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const importingRef = useRef(0);
  const gradingRef = useRef(false);
  const maskJobs = useRef(new Map<string, Promise<void>>());
  const renderJobs = useRef(new Map<string, { running: boolean; again: boolean; requested?: string }>());

  /* ---------------- settings & providers ---------------- */

  useEffect(() => saveSettings(settings), [settings]);

  const loadProviders = useCallback(async () => {
    setProvidersError(null);
    try {
      const list = await api.providers();
      setProviders(list);
      if (!initial.hadSaved && !loginPending.current) {
        // Nothing configured by the user: prefer a provider the server has a key for, else Edify Local.
        const preferred = list.find((p) => p.id !== 'local' && p.serverKeyConfigured && p.supportsVision);
        setSettings((s) => ({ ...s, provider: { ...s.provider, provider: preferred ? preferred.id : 'local' } }));
      }
    } catch (err) {
      setProvidersError(`Couldn't load AI providers: ${errorMessage(err)}`);
    }
  }, [initial.hadSaved]);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  // Returning from "Connect with OpenRouter": swap the one-time code for the user's key.
  useEffect(() => {
    if (!loginPending.current) return;
    loginPending.current = false;
    completeOpenRouterLogin()
      .then((key) => {
        setSettings((s) => ({
          ...s,
          provider: { ...s.provider, provider: 'openrouter', apiKeys: { ...s.provider.apiKeys, openrouter: key } },
        }));
        setNotice('Connected to OpenRouter. You can grade photos now.');
      })
      .catch((err) => setNotice(`OpenRouter login failed: ${errorMessage(err)}`));
  }, []);

  const providerInfo = providers?.find((p) => p.id === settings.provider.provider);
  const canGenerate = !!providerInfo?.supportsImageGeneration;

  /* ---------------- photo state helpers ---------------- */

  const patch = useCallback((id: string, upd: Partial<Photo>) => {
    setPhotos((ps) => ps.map((p) => (p.id === id ? { ...p, ...upd } : p)));
  }, []);

  const patchMany = useCallback((ids: Set<string>, upd: Partial<Photo>) => {
    setPhotos((ps) => ps.map((p) => (ids.has(p.id) ? { ...p, ...upd } : p)));
  }, []);

  /* ---------------- adding photos ---------------- */

  const addFiles = useCallback(async (incoming: File[]) => {
    const accepted = incoming.filter(isAcceptedFile);
    const rejected = incoming.filter((f) => !isAcceptedFile(f));
    const space = Math.max(0, MAX_BATCH - photosRef.current.length - importingRef.current);
    const take = accepted.slice(0, space);
    const rest = accepted.slice(space);
    if (rest.length) {
      setQueue((q) => [...q, ...rest]);
      setLimitMsg(
        `Batch limit is ${MAX_BATCH} — the rest can go in the next batch. ${rest.length} photo${rest.length === 1 ? ' is' : 's are'} queued and will load when you start a new batch.`,
      );
    }
    if (rejected.length) {
      setNotice(
        `Skipped ${rejected.length} file${rejected.length === 1 ? '' : 's'} (${rejected
          .slice(0, 3)
          .map((f) => f.name)
          .join(', ')}${rejected.length > 3 ? '…' : ''}). Edify accepts image files: ${FORMATS_LABEL}.`,
      );
    }
    if (!take.length) return;
    setExported(false);
    importingRef.current += take.length;
    setImporting((n) => n + take.length);
    const failed: string[] = [];
    const reasons = new Set<string>();
    const orders = take.map(() => orderCounter++);
    await runLimited(take, 3, async (file, i) => {
      try {
        const photo = await createPhoto(file, orders[i]);
        setPhotos((ps) => [...ps, photo].sort((a, b) => a.order - b.order));
      } catch (err) {
        failed.push(file.name);
        reasons.add(errorMessage(err));
      } finally {
        importingRef.current--;
        setImporting((n) => n - 1);
      }
    });
    if (failed.length) {
      const why = [...reasons].filter((r) => /RAW|server|not an image|convert/i.test(r)).join(' ');
      setNotice(`Couldn't read ${failed.join(', ')}. ${why || 'The file may be corrupted or in an unsupported format.'}`);
    }
  }, []);

  const removePhoto = useCallback((id: string) => {
    const p = photosRef.current.find((x) => x.id === id);
    if (!p) return;
    URL.revokeObjectURL(p.previewUrl);
    if (p.gradedUrl) URL.revokeObjectURL(p.gradedUrl);
    getPool().drop(id);
    renderJobs.current.delete(id);
    setPhotos((ps) => ps.filter((x) => x.id !== id));
    setEditorId((e) => (e === id ? null : e));
  }, []);

  /* ---------------- segmentation (background) ---------------- */

  const ensureMask = useCallback(
    (id: string): Promise<void> => {
      const existing = maskJobs.current.get(id);
      if (existing) return existing;
      const p = photosRef.current.find((x) => x.id === id);
      if (!p || p.mask) return Promise.resolve();
      const jobP = segmentLimit(async () => {
        try {
          const r = await api.segment(p.jpegBase64);
          const mask = await decodeMaskPng(r.maskPngBase64);
          patch(id, { mask, maskError: undefined });
        } catch (err) {
          patch(id, { maskError: errorMessage(err) });
        }
      }).finally(() => maskJobs.current.delete(id));
      maskJobs.current.set(id, jobP);
      return jobP;
    },
    [patch],
  );

  // When the background is turned on, find the person in each photo.
  useEffect(() => {
    if (bg.mode === 'none') return;
    for (const p of photos) if (!p.mask && !p.maskError && !maskJobs.current.has(p.id)) void ensureMask(p.id);
  }, [bg.mode, photos, ensureMask]);

  useEffect(() => {
    if (bg.mode === 'none') setPhotos((ps) => (ps.some((p) => p.maskError) ? ps.map((p) => ({ ...p, maskError: undefined })) : ps));
  }, [bg.mode]);

  /* ---------------- preview rendering (workers) ---------------- */

  const runRender = useCallback(async (id: string) => {
    const map = renderJobs.current;
    let st = map.get(id);
    if (!st) {
      st = { running: false, again: false };
      map.set(id, st);
    }
    if (st.running) {
      st.again = true;
      return;
    }
    st.running = true;
    try {
      do {
        st.again = false;
        const p = photosRef.current.find((x) => x.id === id);
        if (!p || !p.look) break;
        const bgNow = bgRef.current;
        const refNow = referenceRef.current;
        const sig = sigOf(p, bgNow, refNow);
        st.requested = sig;
        try {
          const blob = await getPool().preview({
            photoId: id,
            sourceKey: sourceKeyFor(p, bgNow),
            getSource: () => ({ image: p.preview, background: bgSpecFor(p, bgNow) }),
            params: p.look.params,
            reference: refMatchOf(refNow),
            seed: p.seed,
          });
          const old = photosRef.current.find((x) => x.id === id);
          if (!old) break;
          const url = URL.createObjectURL(blob);
          if (old.gradedUrl) {
            const prevUrl = old.gradedUrl;
            setTimeout(() => URL.revokeObjectURL(prevUrl), 1000);
          }
          patch(id, { gradedUrl: url, renderedSig: sig });
        } catch (err) {
          console.error('Preview render failed', err);
          patch(id, { status: 'error', error: `Couldn't render the preview: ${errorMessage(err)}` });
          break;
        }
      } while (st.again);
    } finally {
      st.running = false;
    }
  }, [patch]);

  useEffect(() => {
    const t = setTimeout(() => {
      for (const p of photosRef.current) {
        if (p.status !== 'graded' || !p.look) continue;
        const sig = sigOf(p, bgRef.current, referenceRef.current);
        if (sig === p.renderedSig) continue;
        const st = renderJobs.current.get(p.id);
        if (st?.running && st.requested === sig) continue;
        void runRender(p.id);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [photos, bg, reference, runRender]);

  /* ---------------- grading ---------------- */

  const grade = useCallback(
    async (onlyIds?: string[]) => {
      if (gradingRef.current) return;
      const all = photosRef.current;
      let targets = onlyIds ? all.filter((p) => onlyIds.includes(p.id)) : all.filter((p) => p.status !== 'graded');
      if (!onlyIds && targets.length === 0) targets = all;
      if (!targets.length) return;
      gradingRef.current = true;
      setGrading(true);
      setBatchError(null);
      setExported(false);
      const ids = new Set(targets.map((t) => t.id));
      patchMany(ids, { status: 'analyzing', error: undefined });
      try {
        if (bgRef.current.mode !== 'none') {
          let done = 0;
          setJob({ stage: 'segmenting', done: 0, total: targets.length });
          await Promise.all(
            targets.map((t) =>
              ensureMask(t.id).then(() => {
                done++;
                setJob({ stage: 'segmenting', done, total: targets.length });
              }),
            ),
          );
        }
        const s = settingsRef.current;
        const base = {
          provider: toProviderConfig(s.provider),
          vibe: s.vibe,
          notes: s.notes.trim() || undefined,
          mode: s.mode,
        };
        const groups = s.mode === 'unified' ? [targets] : chunk(targets, 4);
        let failedWhole = 0;
        let lastError = '';
        let done = 0;
        setJob({ stage: 'analyzing', done: 0, total: targets.length });
        await runLimited(groups, 2, async (group) => {
          try {
            const res: AnalyzeResponse = await api.analyze({
              ...base,
              images: group.map((p) => ({ id: p.id, jpegBase64: p.jpegBase64, stats: p.stats })),
            });
            const results = new Map((res.results ?? []).map((r) => [r.id, r]));
            const errors = new Map((res.errors ?? []).map((e) => [e.id, e.message]));
            const groupIds = new Set(group.map((g) => g.id));
            setPhotos((ps) =>
              ps.map((p) => {
                if (!groupIds.has(p.id)) return p;
                const r = results.get(p.id);
                if (!r) {
                  return { ...p, status: 'error', error: errors.get(p.id) || 'The AI returned no result for this photo.' };
                }
                const params = sanitizeParams(r.params);
                const category = sanitizeCategory(r.category);
                const lookName = (r.lookName || 'Untitled look').slice(0, 80);
                return {
                  ...p,
                  status: 'graded',
                  error: undefined,
                  ai: { lookName, category, reasoning: r.reasoning || '', params },
                  look: { lookName, category, params: structuredClone(params), edited: false },
                };
              }),
            );
          } catch (err) {
            lastError = errorMessage(err);
            failedWhole += group.length;
            patchMany(new Set(group.map((g) => g.id)), { status: 'error', error: lastError });
          }
          done += group.length;
          setJob({ stage: 'analyzing', done, total: targets.length });
        });
        if (failedWhole === targets.length) setBatchError(lastError || 'Grading failed.');
      } finally {
        gradingRef.current = false;
        setGrading(false);
        setJob(null);
      }
    },
    [ensureMask, patchMany],
  );

  /* ---------------- editing ---------------- */

  const setLookParams = useCallback((id: string, params: GradeParams) => {
    setPhotos((ps) => ps.map((p) => (p.id === id && p.look ? { ...p, look: { ...p.look, params, edited: true } } : p)));
  }, []);

  const resetLook = useCallback((id: string) => {
    setPhotos((ps) =>
      ps.map((p) =>
        p.id === id && p.ai
          ? { ...p, look: { lookName: p.ai.lookName, category: p.ai.category, params: structuredClone(p.ai.params), edited: false } }
          : p,
      ),
    );
  }, []);

  const applyPreset = useCallback((id: string, presetId: string) => {
    const preset = PRESETS.find((x) => x.id === presetId);
    if (!preset) return;
    setPhotos((ps) =>
      ps.map((p) =>
        p.id === id
          ? {
              ...p,
              status: 'graded',
              error: undefined,
              look: { lookName: preset.name, category: preset.category, params: structuredClone(preset.params), edited: true },
            }
          : p,
      ),
    );
  }, []);

  const copyLookToAll = useCallback((id: string) => {
    const src = photosRef.current.find((p) => p.id === id)?.look;
    if (!src) return;
    setPhotos((ps) =>
      ps.map((p) =>
        p.id === id || p.status === 'analyzing'
          ? p
          : {
              ...p,
              status: 'graded',
              error: undefined,
              look: {
                ...src,
                params: structuredClone(src.params),
                edited: !p.ai || JSON.stringify(p.ai.params) !== JSON.stringify(src.params),
              },
            },
      ),
    );
    setNotice(`Copied “${src.lookName}” to all photos.`);
  }, []);

  /* ---------------- export ---------------- */

  const renderFull = useCallback((p: Photo) => {
    if (!p.look) throw new Error('Photo has no look yet');
    return getPool().export({
      file: p.file,
      params: p.look.params,
      reference: refMatchOf(referenceRef.current),
      seed: p.seed,
      background: bgSpecFor(p, bgRef.current),
      quality: 0.92,
    });
  }, []);

  const downloadOne = useCallback(
    async (id: string) => {
      const p = photosRef.current.find((x) => x.id === id);
      if (!p?.look) return;
      setDownloading((s) => new Set(s).add(id));
      try {
        downloadBlob(await renderFull(p), exportName(p.name));
      } catch (err) {
        setNotice(`Couldn't export ${p.name}: ${errorMessage(err)}`);
      } finally {
        setDownloading((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
      }
    },
    [renderFull],
  );

  const exportZip = useCallback(async () => {
    const list = photosRef.current.filter((p) => p.status === 'graded' && p.look);
    if (!list.length) return;
    const names = new Map<string, string>();
    const used = new Set<string>();
    for (const p of list) {
      let name = exportName(p.name);
      for (let n = 2; used.has(name.toLowerCase()); n++) name = exportName(`${p.name.replace(/\.[^.]+$/, '')}-${n}`);
      used.add(name.toLowerCase());
      names.set(p.id, name);
    }
    const state: ExportState = { running: true, done: 0, total: list.length, errors: [] };
    setExportState({ ...state });
    const zip = new JSZip();
    let added = 0;
    await runLimited(list, 2, async (p) => {
      try {
        zip.file(names.get(p.id)!, await renderFull(p));
        added++;
      } catch (err) {
        state.errors.push(`${p.name}: ${errorMessage(err)}`);
      }
      state.done++;
      setExportState({ ...state, errors: [...state.errors] });
    });
    try {
      if (added) {
        const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
        downloadBlob(blob, `edify-${stamp()}.zip`);
        setExported(true);
      }
    } catch (err) {
      state.errors.push(`ZIP: ${errorMessage(err)}`);
    }
    setExportState({ ...state, running: false, errors: [...state.errors] });
  }, [renderFull]);

  const exportLut = useCallback((id: string) => {
    const p = photosRef.current.find((x) => x.id === id);
    if (!p?.look) return;
    const ref = refMatchOf(referenceRef.current);
    const text = exportCube(p.look.params, ref, {
      title: `Edify - ${p.look.lookName}`,
      srcStats: ref ? computeColorStats(p.preview) : undefined,
    });
    downloadBlob(new Blob([text], { type: 'text/plain' }), `${slug(p.look.lookName)}.cube`);
  }, []);

  /* ---------------- new batch ---------------- */

  const newBatch = useCallback(() => {
    for (const p of photosRef.current) {
      URL.revokeObjectURL(p.previewUrl);
      if (p.gradedUrl) URL.revokeObjectURL(p.gradedUrl);
    }
    getPool().drop();
    renderJobs.current.clear();
    maskJobs.current.clear();
    photosRef.current = [];
    setPhotos([]);
    setEditorId(null);
    setExported(false);
    setExportState(null);
    setBatchError(null);
    setNotice(null);
    const next = queue.slice(0, MAX_BATCH);
    const rest = queue.slice(MAX_BATCH);
    setQueue(rest);
    setLimitMsg(
      rest.length
        ? `Batch limit is ${MAX_BATCH} — the rest can go in the next batch. ${rest.length} photo${rest.length === 1 ? ' is' : 's are'} still queued.`
        : null,
    );
    if (next.length) void addFiles(next);
  }, [queue, addFiles]);

  /* ---------------- reference & background ---------------- */

  const onReferenceFile = useCallback(async (f: File) => {
    setRefLoading(true);
    setRefError(null);
    try {
      const { bitmap: bmp } = await openImage(f);
      const px = bitmapToPixels(bmp, 512);
      bmp.close();
      const stats = computeColorStats(px);
      const thumb = await pixelsToBlob(px, 'image/jpeg', 0.85);
      setReference((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { name: f.name, url: URL.createObjectURL(thumb), stats, strength: old?.strength ?? 60 };
      });
    } catch (err) {
      setRefError(`Couldn't read that image: ${errorMessage(err)}`);
    } finally {
      setRefLoading(false);
    }
  }, []);

  const onBgUpload = useCallback(async (f: File) => {
    try {
      const { bitmap, source } = await openImage(f);
      bitmap.close();
      setBg((b) => {
        if (b.uploaded) URL.revokeObjectURL(b.uploaded.url);
        return { ...b, uploaded: { blob: source, url: URL.createObjectURL(source), name: f.name } };
      });
    } catch (err) {
      setNotice(`Couldn't read ${f.name}. ${errorMessage(err)}`);
    }
  }, []);

  const onGenerateBg = useCallback(async () => {
    const prompt = bgRef.current.prompt.trim();
    if (!prompt) return;
    setGenerating(true);
    setGenerateError(null);
    try {
      const first = photosRef.current[0];
      const w = first ? first.preview.width : 1024;
      const h = first ? first.preview.height : 1024;
      const r = await api.generateBackground(toProviderConfig(settingsRef.current.provider), prompt, w, h);
      const blob = base64ToBlob(r.imageBase64, r.mimeType || 'image/png');
      setBg((b) => {
        if (b.generated) URL.revokeObjectURL(b.generated.url);
        return { ...b, generated: { blob, url: URL.createObjectURL(blob), prompt } };
      });
    } catch (err) {
      setGenerateError(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  }, []);

  /* ---------------- drag & drop ---------------- */

  const dragDepth = useRef(0);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const onDragEnter = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current++;
    setDragOver(true);
  };
  const onDragLeave = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };
  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);
    void addFiles(Array.from(e.dataTransfer.files));
  };

  /* ---------------- derived ---------------- */

  const gradedCount = photos.filter((p) => p.status === 'graded' && p.look).length;
  const errorCount = photos.filter((p) => p.status === 'error').length;
  const ungraded = photos.filter((p) => p.status !== 'graded').length;
  const renderingCount = photos.filter((p) => p.status === 'graded' && p.look && !p.gradedUrl).length;
  const editorIndex = editorId ? photos.findIndex((p) => p.id === editorId) : -1;
  const editorPhoto = editorIndex >= 0 ? photos[editorIndex] : null;
  const isLocal = settings.provider.provider === 'local';
  const segmentingCount = bg.mode !== 'none' ? photos.filter((p) => !p.mask && !p.maskError).length : 0;

  const gradeLabel = grading
    ? job?.stage === 'segmenting'
      ? `Finding people… ${job.done}/${job.total}`
      : `Grading… ${job?.done ?? 0}/${job?.total ?? photos.length}`
    : photos.length === 0
      ? 'Grade photos'
      : ungraded === 0
        ? `Re-grade all ${photos.length}`
        : ungraded === photos.length
          ? `Grade ${photos.length} photo${photos.length === 1 ? '' : 's'}`
          : `Grade ${ungraded} new photo${ungraded === 1 ? '' : 's'}`;

  const progress = job ? (job.total ? job.done / job.total : 0) : 0;

  const openEditor = useCallback((id: string) => setEditorId(id), []);
  const retry = useCallback((id: string) => void grade([id]), [grade]);

  return (
    <div className="app" onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          <span className="wordmark">Edify</span>
          <span className="tagline">AI color grading with the AI you already use</span>
        </div>
        <div className="topbar-right">
          {photos.length > 0 && (
            <span className="counter" aria-label={`${photos.length} of ${MAX_BATCH} photos in this batch`}>
              <strong>{photos.length}</strong>/{MAX_BATCH}
              {queue.length > 0 && <span className="muted"> · {queue.length} queued</span>}
            </span>
          )}
          <span className={`provider-chip ${isLocal ? 'local' : ''}`} title="Current AI provider">
            <span className="dot" aria-hidden="true" />
            {(providerInfo?.label ?? (isLocal ? 'Edify Local' : settings.provider.provider)).replace(/\s*\(.*\)\s*$/, '')}
          </span>
        </div>
      </header>

      <div className="layout">
        <aside className="sidebar" aria-label="Settings">
          <div className="sidebar-scroll">
            <ProviderPanel
              providers={providers}
              providersError={providersError}
              value={settings.provider}
              onChange={(provider) => setSettings((s) => ({ ...s, provider }))}
              onRetryProviders={() => void loadProviders()}
            />
            <StylePanel
              vibe={settings.vibe}
              notes={settings.notes}
              mode={settings.mode}
              onVibe={(vibe) => setSettings((s) => ({ ...s, vibe }))}
              onNotes={(notes) => setSettings((s) => ({ ...s, notes }))}
              onMode={(mode) => setSettings((s) => ({ ...s, mode }))}
            />
            <ReferencePanel
              reference={reference}
              loading={refLoading}
              error={refError}
              onFile={(f) => void onReferenceFile(f)}
              onStrength={(strength) => setReference((r) => (r ? { ...r, strength } : r))}
              onClear={() =>
                setReference((r) => {
                  if (r) URL.revokeObjectURL(r.url);
                  return null;
                })
              }
            />
            <BackgroundPanel
              bg={bg}
              canGenerate={canGenerate}
              providerLabel={providerInfo?.label ?? 'This provider'}
              generating={generating}
              generateError={generateError}
              segmentNote={segmentingCount > 0 && photos.length > 0 ? `Finding people in ${segmentingCount} photo${segmentingCount === 1 ? '' : 's'}…` : null}
              onChange={(p) => setBg((b) => ({ ...b, ...p }))}
              onUpload={onBgUpload}
              onGenerate={() => void onGenerateBg()}
            />
          </div>
          <div className="sidebar-foot">
            {grading && (
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="Grading progress">
                <span style={{ width: `${Math.max(4, progress * 100)}%` }} />
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              data-testid="grade-button"
              onClick={() => void grade()}
              disabled={grading || photos.length === 0 || importing > 0}
            >
              {grading && <span className="spinner sm" aria-hidden="true" />}
              {gradeLabel}
            </button>
            <p className="foot-note">The AI only picks grading numbers. People in your photos are never redrawn.</p>
          </div>
        </aside>

        <main className="main" aria-label="Photos">
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={ACCEPT_ATTR}
            className="visually-hidden"
            data-testid="file-input"
            aria-label="Add photos"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void addFiles(files);
            }}
          />

          {limitMsg && (
            <div className="banner banner-info" data-testid="batch-limit-message" role="status">
              <span>{limitMsg}</span>
              <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setLimitMsg(null)}>
                ✕
              </button>
            </div>
          )}
          {notice && (
            <div className="banner banner-neutral" role="status">
              <span>{notice}</span>
              <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNotice(null)}>
                ✕
              </button>
            </div>
          )}
          {batchError && (
            <div className="banner banner-error" role="alert" data-testid="batch-error">
              <div>
                <strong>Grading failed.</strong> {batchError}
                {!isLocal && <div className="small">Check your API key and model, or switch to Edify Local, which needs no key.</div>}
              </div>
              <div className="row gap-sm">
                {!isLocal && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      setSettings((s) => ({ ...s, provider: { ...s.provider, provider: 'local' } }));
                      setBatchError(null);
                    }}
                  >
                    Use Edify Local
                  </button>
                )}
                <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setBatchError(null)}>
                  ✕
                </button>
              </div>
            </div>
          )}

          {photos.length === 0 && importing === 0 ? (
            <EmptyState onPick={() => fileInput.current?.click()} queued={queue.length} />
          ) : (
            <>
              <div className="toolbar">
                <div className="toolbar-left">
                  <h1 className="batch-title">This batch</h1>
                  <span className="muted small">
                    {photos.length} photo{photos.length === 1 ? '' : 's'}
                    {gradedCount > 0 && ` · ${gradedCount} graded`}
                    {errorCount > 0 && ` · ${errorCount} failed`}
                    {importing > 0 && ` · loading ${importing}…`}
                    {renderingCount > 0 && ` · rendering ${renderingCount}…`}
                  </span>
                </div>
                <div className="toolbar-right">
                  {photos.length < MAX_BATCH && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileInput.current?.click()}>
                      + Add photos
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn btn-sm ${exported ? 'btn-ghost' : 'btn-primary'}`}
                    data-testid="export-zip"
                    onClick={() => void exportZip()}
                    disabled={gradedCount === 0 || !!exportState?.running}
                  >
                    {exportState?.running ? `Exporting ${exportState.done}/${exportState.total}…` : `Download all (ZIP)`}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${exported ? 'btn-primary' : 'btn-ghost'}`}
                    data-testid="new-batch"
                    onClick={newBatch}
                    disabled={!!exportState?.running || grading}
                    title="Clear these photos and start the next batch (settings are kept)"
                  >
                    New batch{queue.length > 0 ? ` (${Math.min(queue.length, MAX_BATCH)} queued)` : ''}
                  </button>
                </div>
              </div>

              {exportState && (
                <div className={`export-status ${exportState.running ? '' : exportState.errors.length ? 'warn' : 'done'}`} role="status" data-testid="export-status">
                  {exportState.running ? (
                    <>
                      <span>
                        Rendering full-resolution photos… {exportState.done}/{exportState.total}
                      </span>
                      <div className="progress slim">
                        <span style={{ width: `${(exportState.done / exportState.total) * 100}%` }} />
                      </div>
                    </>
                  ) : (
                    <>
                      <span>
                        {exportState.errors.length
                          ? `Exported ${exportState.total - exportState.errors.length} of ${exportState.total}. ${exportState.errors.join(' · ')}`
                          : `✓ Exported ${exportState.total} photo${exportState.total === 1 ? '' : 's'} at full resolution.`}
                      </span>
                      {exported && (
                        <span className="muted small">
                          Ready for more? <button type="button" className="link-btn" onClick={newBatch}>Start the next batch →</button>
                        </span>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="grid">
                {photos.map((p, i) => (
                  <PhotoCard
                    key={p.id}
                    photo={p}
                    index={i}
                    onOpen={openEditor}
                    onRetry={retry}
                    onRemove={removePhoto}
                    onDownload={(id) => void downloadOne(id)}
                    downloading={downloading.has(p.id)}
                  />
                ))}
                {Array.from({ length: importing }, (_, i) => (
                  <div key={`ph-${i}`} className="card card-placeholder" aria-hidden="true">
                    <div className="card-media shimmer" />
                    <div className="card-body">
                      <div className="line shimmer" />
                    </div>
                  </div>
                ))}
                {photos.length + importing < MAX_BATCH && (
                  <button type="button" className="add-tile" onClick={() => fileInput.current?.click()}>
                    <span className="plus" aria-hidden="true">+</span>
                    <span>Add more</span>
                    <span className="muted small">{MAX_BATCH - photos.length - importing} slots left</span>
                  </button>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {dragOver && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-inner">
            <strong>Drop photos to add them</strong>
            <span>
              {Math.max(0, MAX_BATCH - photos.length)} of {MAX_BATCH} slots free
            </span>
          </div>
        </div>
      )}

      {editorPhoto && (
        <Editor
          photo={editorPhoto}
          index={editorIndex}
          total={photos.length}
          busy={!!editorPhoto.look && sigOf(editorPhoto, bg, reference) !== editorPhoto.renderedSig}
          downloading={downloading.has(editorPhoto.id)}
          onClose={() => setEditorId(null)}
          onNavigate={(d) => {
            if (!photos.length) return;
            const n = (editorIndex + d + photos.length) % photos.length;
            setEditorId(photos[n].id);
          }}
          onParams={setLookParams}
          onReset={resetLook}
          onPreset={applyPreset}
          onCopyToAll={copyLookToAll}
          onExportLut={exportLut}
          onDownload={(id) => void downloadOne(id)}
        />
      )}
    </div>
  );
}
