'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Download,
  Loader2,
  Mic,
  Pause,
  Plus,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  UserRound,
  Volume2,
} from 'lucide-react';
import {
  DEFAULT_VOICE_STUDIO_ID,
  FEIN_VOICE_PROFILES,
  getFeinVoiceProfile,
  type FeinVoiceId,
} from '@/lib/fein-voice-profiles';
import TrainedVoiceAuditionPanel from './TrainedVoiceAuditionPanel';
import {
  INITIAL_VOICE_PROMPTS,
  VOICE_CATEGORY_META,
  type VoicePromptCategory,
  type VoicePromptItem,
} from '@/lib/voice-dataset-prompts';
import {
  TARGET_SAMPLE_RATE,
  applyStudioHighPassFilter,
  classifyMicrophoneLabel,
  trimAndEncodeStudioWav48k,
} from '@/lib/voice-dsp';

interface StoredTake {
  promptId: string;
  category: VoicePromptCategory;
  text: string;
  wavBlob?: Blob;
  cloudAudioUrl?: string;
  cloudSynced?: boolean;
  durationSec: number;
  peakDb: number;
  rmsDb: number;
  noiseFloorDb?: number;
  clipped: boolean;
  sampleRate: number;
  deviceLabel?: string;
  createdAt: string;
}

interface CloudTakeDTO {
  promptId: string;
  category: VoicePromptCategory;
  text: string;
  durationSec: number;
  peakDb: number;
  rmsDb: number;
  noiseFloorDb?: number;
  clipped: boolean;
  sampleRate: number;
  deviceLabel?: string;
  audioUrl: string;
  createdAt: string;
}

interface MicDeviceOption {
  deviceId: string;
  label: string;
}

interface CalibrationReport {
  noiseFloorDb: number;
  voicePeakDb: number;
  voiceRmsDb: number;
  snrDb: number;
  clipped: boolean;
  verdict: 'excellent' | 'too_quiet' | 'too_hot' | 'noisy_room';
  advice: string;
}

function dbNameForVoice(voiceId: FeinVoiceId): string {
  return voiceId === 'minh' ? 'roleflip_voice_studio_v1' : `roleflip_voice_studio_v2_${voiceId}`;
}
const STORE_TAKES = 'takes';
const STORE_PROMPTS = 'custom_prompts';

const WORKLET_CODE = `
class StudioPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length > 0) {
      const copy = new Float32Array(ch.length);
      copy.set(ch);
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('studio-pcm-capture', StudioPcmCaptureProcessor);
`;

function openVoiceDb(voiceId: FeinVoiceId = DEFAULT_VOICE_STUDIO_ID): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbNameForVoice(voiceId), 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TAKES)) {
        db.createObjectStore(STORE_TAKES, { keyPath: 'promptId' });
      }
      if (!db.objectStoreNames.contains(STORE_PROMPTS)) {
        db.createObjectStore(STORE_PROMPTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAllTakes(voiceId: FeinVoiceId): Promise<StoredTake[]> {
  const db = await openVoiceDb(voiceId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TAKES, 'readonly');
    const req = tx.objectStore(STORE_TAKES).getAll();
    req.onsuccess = () => resolve((req.result || []) as StoredTake[]);
    req.onerror = () => reject(req.error);
  });
}

async function idbSaveTake(take: StoredTake, voiceId: FeinVoiceId): Promise<void> {
  const db = await openVoiceDb(voiceId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TAKES, 'readwrite');
    tx.objectStore(STORE_TAKES).put(take);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDeleteTake(promptId: string, voiceId: FeinVoiceId): Promise<void> {
  const db = await openVoiceDb(voiceId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TAKES, 'readwrite');
    tx.objectStore(STORE_TAKES).delete(promptId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetCustomPrompts(voiceId: FeinVoiceId): Promise<VoicePromptItem[]> {
  const db = await openVoiceDb(voiceId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROMPTS, 'readonly');
    const req = tx.objectStore(STORE_PROMPTS).getAll();
    req.onsuccess = () => resolve((req.result || []) as VoicePromptItem[]);
    req.onerror = () => reject(req.error);
  });
}

async function idbSaveCustomPrompts(items: VoicePromptItem[], voiceId: FeinVoiceId): Promise<void> {
  const db = await openVoiceDb(voiceId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROMPTS, 'readwrite');
    const store = tx.objectStore(STORE_PROMPTS);
    for (const item of items) store.put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Pure-TS uncompressed STORE ZIP writer
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function buildDatasetZipBlob(entries: Array<{ name: string; data: Uint8Array }>): Promise<Blob> {
  const enc = new TextEncoder();
  const localParts: BlobPart[] = [];
  const centralParts: BlobPart[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.byteLength;

    const localHeader = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(localHeader);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    new Uint8Array(localHeader, 30).set(nameBytes);

    localParts.push(localHeader, new Uint8Array(entry.data));

    const centralHeader = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(centralHeader);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(centralHeader, 46).set(nameBytes);

    centralParts.push(centralHeader);
    offset += 30 + nameBytes.length + size;
  }

  const centralSize = centralParts.reduce((s, p) => s + (p as ArrayBuffer).byteLength, 0);
  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

function formatHoursMinutes(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = Math.floor(totalSec % 60);
  if (hrs > 0) return `${hrs}g ${String(mins).padStart(2, '0')}p ${String(secs).padStart(2, '0')}s`;
  return `${mins}p ${String(secs).padStart(2, '0')}s`;
}

function createBrowserAudioContext(sampleRate: number): AudioContext {
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  try {
    return new Ctx({ sampleRate });
  } catch {
    return new Ctx();
  }
}

interface ProfileSummaryDTO {
  id: FeinVoiceId;
  shortName: string;
  fullName: string;
  primaryEmail: string;
  clipCount: number;
  totalDurationSec: number;
  anchorPromptId: string | null;
  hasCustomVoiceReady: boolean;
}

export default function VoiceStudioClient({
  initialVoiceId = DEFAULT_VOICE_STUDIO_ID,
}: {
  initialVoiceId?: FeinVoiceId;
}) {
  const [voiceId, setVoiceId] = useState<FeinVoiceId>(initialVoiceId);
  const [profilesSummary, setProfilesSummary] = useState<ProfileSummaryDTO[]>([]);
  const [publishingAnchor, setPublishingAnchor] = useState(false);
  const activeProfile = getFeinVoiceProfile(voiceId);
  const [prompts, setPrompts] = useState<VoicePromptItem[]>(INITIAL_VOICE_PROMPTS);
  const [takesByPrompt, setTakesByPrompt] = useState<Record<string, StoredTake>>({});
  const [filterCat, setFilterCat] = useState<VoicePromptCategory | 'all'>('all');
  const [currentIdx, setCurrentIdx] = useState(0);

  // Maono PD200X & Microphone hardware state
  const [micDevices, setMicDevices] = useState<MicDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [activeStreamSpec, setActiveStreamSpec] = useState<string>('');
  const [enableHighPass75Hz, setEnableHighPass75Hz] = useState(true);
  const [showChecklist, setShowChecklist] = useState(false);

  // 6-second Room & Gain Calibration state
  const [calibrating, setCalibrating] = useState(false);
  const [calibPhase, setCalibPhase] = useState<'idle' | 'silence' | 'speech'>('idle');
  const [calibReport, setCalibReport] = useState<CalibrationReport | null>(null);

  // Live Recording state
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [vuPct, setVuPct] = useState(0);
  const [livePeakDb, setLivePeakDb] = useState(-60);
  const [livePeakClipped, setLivePeakClipped] = useState(false);

  // Cloud R2 Sync & Export state
  const [cloudEnabled, setCloudEnabled] = useState(false);
  const [syncingCount, setSyncingCount] = useState(0);
  const [expanding, setExpanding] = useState(false);
  const [expandBatchCount, setExpandBatchCount] = useState<number>(150);
  const [expandDomain, setExpandDomain] = useState(
    'Computer Science, AI, Deep Learning, Linear Algebra, Distributed Systems & Cloud',
  );
  const [exporting, setExporting] = useState(false);
  const [customScriptLine, setCustomScriptLine] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const recStartedAtRef = useRef<number>(0);
  const recTimerRef = useRef<number | null>(null);
  const calibTimerRef = useRef<number | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string>('');
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  /** Set while the browser is asking for the microphone, so a second key press cannot open it twice. */
  const openingRef = useRef(false);
  const mountedRef = useRef(true);
  /** The sentence on screen when recording started. The take belongs to it, whatever the filter does later. */
  const [recordingPrompt, setRecordingPrompt] = useState<VoicePromptItem | null>(null);
  // An upload can end after the person moved to another studio or recorded the sentence again.
  const voiceIdRef = useRef(voiceId);
  voiceIdRef.current = voiceId;
  const takesRef = useRef(takesByPrompt);
  takesRef.current = takesByPrompt;

  // Refresh available audio inputs and auto-prefer Maono PD200X whenever connected
  const refreshAudioDevices = useCallback(async (requestPermissionIfUnlabeled = false) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      let list = await navigator.mediaDevices.enumerateDevices();
      const hasLabels = list.some((d) => d.kind === 'audioinput' && d.label.trim().length > 0);
      if (requestPermissionIfUnlabeled && !hasLabels) {
        const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        tempStream.getTracks().forEach((t) => t.stop());
        list = await navigator.mediaDevices.enumerateDevices();
      }
      const inputs = list
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label?.trim() || `Micro #${idx + 1} (Bấm «Quét & Khoá mic Maono» để hiện tên)`,
        }));
      setMicDevices(inputs);

      setSelectedDeviceId((prev) => {
        const maono = inputs.find((d) => /maono|pd200/i.test(d.label));
        if (maono) {
          // Always auto-lock onto Maono PD200X unless user already picked Maono
          const prevObj = inputs.find((d) => d.deviceId === prev);
          if (!prev || !prevObj || !/maono|pd200/i.test(prevObj.label)) {
            return maono.deviceId;
          }
        }
        if (prev && inputs.some((d) => d.deviceId === prev)) return prev;
        const usbPro = inputs.find((d) => classifyMicrophoneLabel(d.label).isExternalUsbOrPro);
        return usbPro?.deviceId || inputs[0]?.deviceId || '';
      });
    } catch {
      // Ignore permission rejection until user clicks record/scan
    }
  }, []);

  useEffect(() => {
    void refreshAudioDevices(false);
    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return;
    const onChange = () => void refreshAudioDevices(false);
    media.addEventListener('devicechange', onChange);
    return () => media.removeEventListener('devicechange', onChange);
  }, [refreshAudioDevices]);

  // Keep screen awake during teleprompter studio sessions (both laptop & mobile)
  useEffect(() => {
    let active = true;
    const requestWake = async () => {
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock;
        if (wl && active && document.visibilityState === 'visible') {
          wakeLockRef.current = await wl.request('screen');
        }
      } catch {
        // WakeLock unsupported or denied
      }
    };
    void requestWake();
    const onVis = () => {
      if (document.visibilityState === 'visible') void requestWake();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVis);
      void wakeLockRef.current?.release().catch(() => {});
    };
  }, []);

  // Hydrate takes & custom prompts from BOTH IndexedDB and Cloudflare R2 for the selected `voiceId`
  useEffect(() => {
    let cancelled = false;
    setTakesByPrompt({});
    void (async () => {
      const mergedTakes: Record<string, StoredTake> = {};
      let localPrompts: VoicePromptItem[] = [];

      try {
        const [savedTakes, savedPrompts] = await Promise.all([
          idbGetAllTakes(voiceId),
          idbGetCustomPrompts(voiceId),
        ]);
        for (const t of savedTakes) mergedTakes[t.promptId] = t;
        localPrompts = savedPrompts;
      } catch {
        // IndexedDB unavailable in private sandbox
      }

      try {
        const res = await fetch(
          `/api/teacher/voice-studio/takes?voiceId=${encodeURIComponent(voiceId)}`,
          { cache: 'no-store' },
        );
        if (res.ok) {
          const data = (await res.json()) as {
            cloudEnabled?: boolean;
            profilesSummary?: ProfileSummaryDTO[];
            takes?: CloudTakeDTO[];
            customPrompts?: VoicePromptItem[];
          };
          if (!cancelled) {
            setCloudEnabled(Boolean(data.cloudEnabled));
            if (Array.isArray(data.profilesSummary)) setProfilesSummary(data.profilesSummary);
          }
          for (const ct of data.takes || []) {
            const existing = mergedTakes[ct.promptId];
            mergedTakes[ct.promptId] = {
              promptId: ct.promptId,
              category: ct.category,
              text: ct.text,
              wavBlob: existing?.wavBlob,
              cloudAudioUrl: ct.audioUrl,
              cloudSynced: true,
              durationSec: ct.durationSec,
              peakDb: ct.peakDb,
              rmsDb: ct.rmsDb,
              noiseFloorDb: ct.noiseFloorDb,
              clipped: ct.clipped,
              sampleRate: ct.sampleRate || TARGET_SAMPLE_RATE,
              deviceLabel: ct.deviceLabel || existing?.deviceLabel,
              createdAt: ct.createdAt,
            };
          }
          if (Array.isArray(data.customPrompts) && data.customPrompts.length > 0) {
            localPrompts = [...localPrompts, ...data.customPrompts];
          }
        }
      } catch {
        // Offline mode: use IndexedDB
      }

      if (cancelled) return;
      setTakesByPrompt(mergedTakes);
      if (localPrompts.length > 0) {
        setPrompts((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const extra: VoicePromptItem[] = [];
          for (const p of localPrompts) {
            if (!seen.has(p.id)) {
              seen.add(p.id);
              extra.push(p);
            }
          }
          return [...prev, ...extra];
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [voiceId]);

  const uploadTakeToCloud = useCallback(async (take: StoredTake, targetVoiceId: FeinVoiceId): Promise<boolean> => {
    if (!take.wavBlob) return false;
    setSyncingCount((c) => c + 1);
    try {
      const form = new FormData();
      form.append('audio', take.wavBlob, `${take.promptId}.wav`);
      form.append(
        'meta',
        JSON.stringify({
          voiceId: targetVoiceId,
          promptId: take.promptId,
          category: take.category,
          text: take.text,
          durationSec: take.durationSec,
          peakDb: take.peakDb,
          rmsDb: take.rmsDb,
          noiseFloorDb: take.noiseFloorDb,
          clipped: take.clipped,
          sampleRate: take.sampleRate,
          deviceLabel: take.deviceLabel,
        }),
      );
      const res = await fetch('/api/teacher/voice-studio/takes', {
        method: 'POST',
        body: form,
      });
      if (!res.ok) return false;
      const json = (await res.json()) as {
        take?: CloudTakeDTO;
        cloudEnabled?: boolean;
        profilesSummary?: ProfileSummaryDTO[];
      };
      if (typeof json.cloudEnabled === 'boolean') setCloudEnabled(json.cloudEnabled);
      if (Array.isArray(json.profilesSummary)) setProfilesSummary(json.profilesSummary);
      const updated: StoredTake = {
        ...take,
        cloudSynced: true,
        cloudAudioUrl: json.take?.audioUrl || take.cloudAudioUrl,
      };
      const sameStudio = voiceIdRef.current === targetVoiceId;
      const isLatest = (current?: StoredTake) => current?.createdAt === take.createdAt;
      if (sameStudio && !isLatest(takesRef.current[take.promptId])) return true;
      await idbSaveTake(updated, targetVoiceId).catch(() => {});
      if (sameStudio)
        setTakesByPrompt((prev) =>
          isLatest(prev[take.promptId]) ? { ...prev, [take.promptId]: updated } : prev,
        );
      return true;
    } catch {
      return false;
    } finally {
      setSyncingCount((c) => Math.max(0, c - 1));
    }
  }, []);

  const syncAllUnsyncedTakes = useCallback(async () => {
    const unsynced = Object.values(takesByPrompt).filter((t) => !t.cloudSynced && t.wavBlob);
    if (!unsynced.length) {
      setStatusMsg('Tất cả bản thu đã được đồng bộ lên đám mây.');
      return;
    }
    let ok = 0;
    for (const t of unsynced) {
      if (await uploadTakeToCloud(t, voiceId)) ok++;
    }
    await fetch('/api/teacher/voice-studio/takes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'flush_manifest', voiceId }),
    }).catch(() => {});
    setStatusMsg(`Đã đồng bộ ${ok}/${unsynced.length} bản thu của ${activeProfile.shortName}.`);
  }, [activeProfile.shortName, takesByPrompt, uploadTakeToCloud, voiceId]);

  const publishAnchorForCurrentProfile = useCallback(
    async (preferredPromptId?: string) => {
      if (publishingAnchor) return;
      setPublishingAnchor(true);
      setErrorMsg('');
      try {
        const res = await fetch('/api/teacher/voice-studio/takes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'publish_anchor',
            voiceId,
            ...(preferredPromptId ? { promptId: preferredPromptId } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          anchorPromptId?: string;
          reloadedGpu?: boolean;
          profilesSummary?: ProfileSummaryDTO[];
        };
        if (!res.ok) throw new Error(data.error || 'Chưa thể kích hoạt mẫu giọng.');
        if (Array.isArray(data.profilesSummary)) setProfilesSummary(data.profilesSummary);
        setStatusMsg(
          `★ Đã kích hoạt bản thu «${data.anchorPromptId}» làm giọng Fein chính thức cho ${activeProfile.fullName}!`,
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể kích hoạt giọng Fein.');
      } finally {
        setPublishingAnchor(false);
      }
    },
    [activeProfile.fullName, publishingAnchor, voiceId],
  );

  const selectedDeviceObj = useMemo(
    () => micDevices.find((d) => d.deviceId === selectedDeviceId) || micDevices[0],
    [micDevices, selectedDeviceId],
  );

  const selectedMicClass = useMemo(
    () => classifyMicrophoneLabel(selectedDeviceObj?.label || ''),
    [selectedDeviceObj],
  );

  const filteredPrompts = useMemo(() => {
    if (filterCat !== 'all') return prompts.filter((p) => p.category === filterCat);
    const priority: Record<VoicePromptCategory, number> = {
      special_notation: 0,
      bilingual_stem: 1,
      en_academic: 2,
      fein_socratic: 3,
      vi_lecture: 4,
    };
    return [...prompts].sort((a, b) => priority[a.category] - priority[b.category]);
  }, [filterCat, prompts]);

  const promptCountByCat = useMemo(() => {
    const counts: Record<VoicePromptCategory, number> = {
      special_notation: 0,
      bilingual_stem: 0,
      en_academic: 0,
      fein_socratic: 0,
      vi_lecture: 0,
    };
    for (const p of prompts) counts[p.category] = (counts[p.category] || 0) + 1;
    return counts;
  }, [prompts]);

  const activePrompt = recordingPrompt || filteredPrompts[currentIdx] || filteredPrompts[0] || prompts[0];
  const activeTake = activePrompt ? takesByPrompt[activePrompt.id] : undefined;

  const stats = useMemo(() => {
    const all = Object.values(takesByPrompt);
    const totalSec = all.reduce((s, t) => s + t.durationSec, 0);
    const synced = all.filter((t) => t.cloudSynced).length;
    const byCat: Record<VoicePromptCategory, number> = {
      special_notation: 0,
      vi_lecture: 0,
      bilingual_stem: 0,
      en_academic: 0,
      fein_socratic: 0,
    };
    for (const t of all) {
      byCat[t.category] = (byCat[t.category] || 0) + t.durationSec;
    }
    return { count: all.length, synced, totalSec, byCat };
  }, [takesByPrompt]);

  const cleanupRecordingNodes = useCallback(() => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (calibTimerRef.current) {
      window.clearTimeout(calibTimerRef.current);
      calibTimerRef.current = null;
    }
    workletNodeRef.current?.disconnect();
    workletNodeRef.current = null;
    processorRef.current?.disconnect();
    processorRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupRecordingNodes();
      previewAudioRef.current?.pause();
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    };
  }, [cleanupRecordingNodes]);

  // Shared Raw 48kHz Studio Stream initializer (locks onto selected Maono PD200X & disables AGC/NS/EC)
  const openStudioAudioCapture = useCallback(
    async (onChunk: (samples: Float32Array) => void) => {
      const baseAudio: MediaTrackConstraints = {
        ...(selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : {}),
        channelCount: { ideal: 1 },
        sampleRate: { ideal: TARGET_SAMPLE_RATE },
        sampleSize: { ideal: 24 },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
      } catch (err) {
        // The person said no. Asking again would only show the same question twice.
        if (err instanceof DOMException && err.name === 'NotAllowedError') throw err;
        // Fallback if exact deviceId became stale after USB replug
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            sampleRate: TARGET_SAMPLE_RATE,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
      }

      // Kept from here on, so that every way out of this function can close the microphone.
      streamRef.current = stream;
      const stopIfClosed = () => {
        if (mountedRef.current) return;
        cleanupRecordingNodes();
        throw new Error('Phòng thu đã đóng.');
      };
      stopIfClosed();

      const track = stream.getAudioTracks()[0];
      const settings = track?.getSettings?.() || {};
      const actualLabel = track?.label || selectedDeviceObj?.label || 'USB Microphone';
      const actualRate = settings.sampleRate || TARGET_SAMPLE_RATE;
      const rawFlags =
        settings.echoCancellation === false &&
        settings.noiseSuppression === false &&
        settings.autoGainControl === false
          ? 'Raw Studio PCM (AGC/NS/EC: OFF)'
          : 'PCM Mono';
      setActiveStreamSpec(`${actualLabel} · ${actualRate} Hz · ${rawFlags}`);
      void refreshAudioDevices(false);

      const ctx = createBrowserAudioContext(TARGET_SAMPLE_RATE);
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      stopIfClosed();
      const source = ctx.createMediaStreamSource(stream);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0; // Never monitor in browser with latency — use Maono PD200X 3.5mm jack!

      let attachedWorklet = false;
      if (ctx.audioWorklet) {
        try {
          const blobUrl = URL.createObjectURL(new Blob([WORKLET_CODE], { type: 'application/javascript' }));
          await ctx.audioWorklet.addModule(blobUrl);
          URL.revokeObjectURL(blobUrl);
          const worklet = new AudioWorkletNode(ctx, 'studio-pcm-capture', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          worklet.port.onmessage = (ev: MessageEvent<Float32Array>) => {
            onChunk(ev.data);
          };
          source.connect(worklet);
          worklet.connect(silentGain);
          silentGain.connect(ctx.destination);
          workletNodeRef.current = worklet;
          attachedWorklet = true;
        } catch {
          attachedWorklet = false;
        }
      }

      if (!attachedWorklet) {
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        proc.onaudioprocess = (ev) => {
          const input = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(input.length);
          copy.set(input);
          onChunk(copy);
        };
        source.connect(proc);
        proc.connect(silentGain);
        silentGain.connect(ctx.destination);
        processorRef.current = proc;
      }

      stopIfClosed();
      return { ctx, actualLabel };
    },
    [cleanupRecordingNodes, refreshAudioDevices, selectedDeviceId, selectedDeviceObj],
  );

  // 6-second Room Noise & Maono PD200X Gain Knob Calibration Wizard
  const runMaonoCalibration = useCallback(async () => {
    if (recording || calibrating || openingRef.current) return;
    openingRef.current = true;
    setErrorMsg('');
    setStatusMsg('');
    setCalibReport(null);
    setCalibrating(true);
    setCalibPhase('silence');
    setLivePeakClipped(false);

    const silenceChunks: Float32Array[] = [];
    const speechChunks: Float32Array[] = [];
    let phase: 'silence' | 'speech' = 'silence';

    try {
      const { ctx } = await openStudioAudioCapture((chunk) => {
        if (phase === 'silence') silenceChunks.push(chunk);
        else speechChunks.push(chunk);

        let peak = 0;
        let sq = 0;
        for (let i = 0; i < chunk.length; i++) {
          const a = Math.abs(chunk[i]);
          if (a > peak) peak = a;
          sq += chunk[i] * chunk[i];
        }
        const pDb = 20 * Math.log10(Math.max(1e-5, peak));
        setLivePeakDb(Number(pDb.toFixed(1)));
        if (peak >= 0.985) setLivePeakClipped(true);
        const rmsDb = 20 * Math.log10(Math.max(1e-5, Math.sqrt(sq / chunk.length)));
        setVuPct(Math.max(0, Math.min(100, Math.round(((rmsDb + 60) / 60) * 100))));
      });

      window.setTimeout(() => {
        phase = 'speech';
        setCalibPhase('speech');
      }, 2000);

      calibTimerRef.current = window.setTimeout(() => {
        const sr = ctx.sampleRate || TARGET_SAMPLE_RATE;
        cleanupRecordingNodes();
        setCalibrating(false);
        setCalibPhase('idle');
        setVuPct(0);

        const merge = (arr: Float32Array[]) => {
          const len = arr.reduce((s, c) => s + c.length, 0);
          const out = new Float32Array(len);
          let off = 0;
          for (const c of arr) {
            out.set(c, off);
            off += c.length;
          }
          return enableHighPass75Hz ? applyStudioHighPassFilter(out, sr, 75) : out;
        };

        const sil = merge(silenceChunks);
        const sp = merge(speechChunks);

        let silSq = 0;
        for (let i = 0; i < sil.length; i++) silSq += sil[i] * sil[i];
        const noiseFloorDb = Number(
          (20 * Math.log10(Math.max(1e-5, Math.sqrt(silSq / Math.max(1, sil.length))))).toFixed(1),
        );

        let spPeak = 0;
        let spSq = 0;
        for (let i = 0; i < sp.length; i++) {
          const a = Math.abs(sp[i]);
          if (a > spPeak) spPeak = a;
          spSq += sp[i] * sp[i];
        }
        const voicePeakDb = Number((20 * Math.log10(Math.max(1e-5, spPeak))).toFixed(1));
        const voiceRmsDb = Number(
          (20 * Math.log10(Math.max(1e-5, Math.sqrt(spSq / Math.max(1, sp.length))))).toFixed(1),
        );
        const snrDb = Number((voiceRmsDb - noiseFloorDb).toFixed(1));
        const clipped = spPeak >= 0.985;

        let verdict: CalibrationReport['verdict'] = 'excellent';
        let advice =
          '✅ Chuẩn Vàng Phòng thu Maono PD200X! Đỉnh âm thanh nằm đúng vùng tối ưu (-16 đến -4 dBFS) và nền phòng cực tĩnh. Hãy giữ nguyên vị trí mic này để thu toàn bộ Dataset!';

        if (clipped || voicePeakDb > -2.5) {
          verdict = 'too_hot';
          advice =
            '⚠ Âm lượng đang QUÁ LỚN dễ vỡ tiếng! Hãy bấm núm tròn trên thân Maono PD200X sang đèn XANH DƯƠNG (Gain) rồi vặn giảm nhẹ sang trái (về khoảng 65–70%), đồng thời đặt đầu mic cách miệng 12–15 cm chếch góc 30°.';
        } else if (voicePeakDb < -18) {
          verdict = 'too_quiet';
          advice =
            '🔉 Giọng thu hơi nhỏ! Hãy kiểm tra: (1) Nói thẳng vào ĐỈNH MIC (mặt có mút lọc gió của PD200X, không nói vào cạnh bên), cách miệng 10–14 cm; (2) Bấm núm tròn PD200X sang đèn XANH DƯƠNG rồi vặn tăng sang phải lên mức 75–85%.';
        } else if (noiseFloorDb > -42 || snrDb < 24) {
          verdict = 'noisy_room';
          advice =
            '💨 Nền phòng đang hơi ồn (> -42 dBFS)! Hãy tắt quạt thổi trực tiếp vào mic, đóng cửa sổ, và kiểm tra chắc chắn bạn đã chọn đúng «Maono PD200X» chứ không phải mic laptop.';
        }

        setCalibReport({
          noiseFloorDb,
          voicePeakDb,
          voiceRmsDb,
          snrDb,
          clipped,
          verdict,
          advice,
        });
      }, 6000);
    } catch (err) {
      setCalibrating(false);
      setCalibPhase('idle');
      cleanupRecordingNodes();
      setErrorMsg(
        err instanceof Error
          ? `Không thể kiểm tra Micro: ${err.message}`
          : 'Vui lòng cấp quyền truy cập Micro trên trình duyệt.',
      );
    } finally {
      openingRef.current = false;
    }
  }, [calibrating, cleanupRecordingNodes, enableHighPass75Hz, openStudioAudioCapture, recording]);

  const startRecording = useCallback(async () => {
    if (!activePrompt || recording || calibrating || openingRef.current) return;
    openingRef.current = true;
    setRecordingPrompt(activePrompt);
    setErrorMsg('');
    setStatusMsg('');
    previewAudioRef.current?.pause();

    try {
      pcmChunksRef.current = [];
      setLivePeakClipped(false);
      setLivePeakDb(-60);
      setRecSeconds(0);

      await openStudioAudioCapture((chunk) => {
        pcmChunksRef.current.push(chunk);
        let peak = 0;
        let sq = 0;
        for (let i = 0; i < chunk.length; i++) {
          const a = Math.abs(chunk[i]);
          if (a > peak) peak = a;
          sq += chunk[i] * chunk[i];
        }
        const pDb = 20 * Math.log10(Math.max(1e-5, peak));
        setLivePeakDb((prev) => (pDb > prev ? Number(pDb.toFixed(1)) : Number((prev * 0.92 + pDb * 0.08).toFixed(1))));
        if (peak >= 0.985) setLivePeakClipped(true);
        const rmsDb = 20 * Math.log10(Math.max(1e-5, Math.sqrt(sq / chunk.length)));
        setVuPct(Math.max(0, Math.min(100, Math.round(((rmsDb + 60) / 60) * 100))));
      });

      setRecording(true);
      recStartedAtRef.current = Date.now();
      recTimerRef.current = window.setInterval(() => {
        setRecSeconds(Number(((Date.now() - recStartedAtRef.current) / 1000).toFixed(1)));
      }, 100);
    } catch (err) {
      cleanupRecordingNodes();
      setRecordingPrompt(null);
      setErrorMsg(
        err instanceof Error
          ? `Không mở được Micro: ${err.message}`
          : 'Vui lòng cấp quyền Micro trên trình duyệt để thu âm.',
      );
    } finally {
      openingRef.current = false;
    }
  }, [activePrompt, calibrating, cleanupRecordingNodes, openStudioAudioCapture, recording]);

  const stopRecordingAndSave = useCallback(
    async (advanceNext = true) => {
      if (!recording || !activePrompt) return;
      const sr = audioCtxRef.current?.sampleRate || TARGET_SAMPLE_RATE;
      const usedLabel = selectedDeviceObj?.label || activeStreamSpec.split('·')[0]?.trim() || 'Maono PD200X';
      const chunks = pcmChunksRef.current;
      // A second press before the next render finds nothing left to save.
      pcmChunksRef.current = [];
      setRecording(false);
      setRecordingPrompt(null);
      setVuPct(0);
      cleanupRecordingNodes();

      if (!chunks.length) return;
      const encoded = trimAndEncodeStudioWav48k(chunks, sr, { enableHighPass75Hz });
      if (encoded.durationSec < 1.2) {
        setErrorMsg('Bản thu quá ngắn (< 1.2 giây). Hãy đọc trọn vẹn câu rồi bấm Dừng nhé.');
        return;
      }

      const wavBlob = new Blob([new Uint8Array(encoded.wavBytes)], { type: 'audio/wav' });
      const take: StoredTake = {
        promptId: activePrompt.id,
        category: activePrompt.category,
        text: activePrompt.text,
        wavBlob,
        cloudSynced: false,
        durationSec: encoded.durationSec,
        peakDb: encoded.peakDb,
        rmsDb: encoded.rmsDb,
        noiseFloorDb: encoded.noiseFloorDb,
        clipped: encoded.clipped,
        sampleRate: TARGET_SAMPLE_RATE,
        deviceLabel: usedLabel,
        createdAt: new Date().toISOString(),
      };

      await idbSaveTake(take, voiceId).catch(() => {});
      setTakesByPrompt((prev) => ({ ...prev, [activePrompt.id]: take }));
      void uploadTakeToCloud(take, voiceId);

      if (encoded.clipped) {
        setErrorMsg(
          `Đã lưu (${encoded.durationSec}s) nhưng phát hiện VỠ TIẾNG (${encoded.peakDb} dBFS)! Hãy vặn giảm nhẹ núm Xanh dương trên Maono PD200X hoặc lùi ra 12–15cm rồi bấm R thu lại câu này.`,
        );
      } else {
        setStatusMsg(`Đã lưu bản thu (${encoded.durationSec}s · ${encoded.peakDb} dBFS).`);
        // The list may have changed while recording; then the next sentence is already the one on screen.
        const stillHere = filteredPrompts[currentIdx]?.id === activePrompt.id;
        if (advanceNext && stillHere && currentIdx < filteredPrompts.length - 1) {
          setCurrentIdx((i) => i + 1);
        }
      }
    },
    [
      activePrompt,
      activeStreamSpec,
      cleanupRecordingNodes,
      currentIdx,
      enableHighPass75Hz,
      filteredPrompts,
      recording,
      selectedDeviceObj,
      uploadTakeToCloud,
      voiceId,
    ],
  );

  const playActiveTake = useCallback(() => {
    if (!activeTake) return;
    previewAudioRef.current?.pause();
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    }
    let srcUrl = '';
    if (activeTake.wavBlob) {
      srcUrl = URL.createObjectURL(activeTake.wavBlob);
      previewUrlRef.current = srcUrl;
    } else if (activeTake.cloudAudioUrl) {
      srcUrl = activeTake.cloudAudioUrl;
    }
    if (!srcUrl) return;
    const player = new Audio(srcUrl);
    previewAudioRef.current = player;
    void player.play().catch(() => {});
  }, [activeTake]);

  // B starts the sentence again. An earlier take stays until the new one is saved over it.
  const resetAndRerecordCurrent = useCallback(() => {
    if (!activePrompt || calibrating) return;
    previewAudioRef.current?.pause();
    setErrorMsg('');

    if (recording) {
      pcmChunksRef.current = [];
      recStartedAtRef.current = Date.now();
      setRecSeconds(0);
      setLivePeakClipped(false);
      setLivePeakDb(-60);
      setVuPct(0);
      setStatusMsg('↺ Đã reset đoạn ghi âm về 0.0s — bạn đọc lại câu này ngay từ đầu nhé!');
      return;
    }

    void startRecording();
  }, [activePrompt, calibrating, recording, startRecording]);

  // Keyboard shortcuts for rapid 3-6h studio sessions: Space = Start/Stop+Next, B = Reset 0s & Re-record, P = Play, R = Re-record
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT|SUMMARY)$/.test(target?.tagName || '')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        // A held key repeats, which would stop the take it has just started.
        if (e.repeat) return;
        if (recording) void stopRecordingAndSave(true);
        else void startRecording();
      } else if (e.repeat) {
        return;
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        resetAndRerecordCurrent();
      } else if (e.key.toLowerCase() === 'p' && !recording && activeTake) {
        e.preventDefault();
        playActiveTake();
      } else if (e.key.toLowerCase() === 'r' && !recording) {
        e.preventDefault();
        void startRecording();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTake, playActiveTake, recording, resetAndRerecordCurrent, startRecording, stopRecordingAndSave]);

  async function generateMorePrompts(cat: VoicePromptCategory, customCount?: number) {
    const batchCount = customCount || expandBatchCount;
    setExpanding(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await fetch('/api/teacher/voice-studio/expand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: cat, domain: expandDomain, count: batchCount }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể sinh thêm câu đọc.');
      const newItems = (data.items || []) as VoicePromptItem[];
      await idbSaveCustomPrompts(newItems, voiceId).catch(() => {});
      setPrompts((prev) => [...prev, ...newItems]);
      setFilterCat(cat);
      setStatusMsg(`Đã bổ sung thêm ${newItems.length} câu thu âm mới cho mục «${VOICE_CATEGORY_META[cat].label}»!`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ.');
    } finally {
      setExpanding(false);
    }
  }

  async function addManualPrompt(e: React.FormEvent) {
    e.preventDefault();
    const text = customScriptLine.replace(/\s+/g, ' ').trim();
    if (text.length < 10) return;
    const cat: VoicePromptCategory = filterCat === 'all' ? 'bilingual_stem' : filterCat;
    const item: VoicePromptItem = {
      id: `manual-${Date.now().toString(36)}`,
      category: cat,
      text,
    };
    await idbSaveCustomPrompts([item], voiceId).catch(() => {});
    void fetch('/api/teacher/voice-studio/takes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save_prompts', voiceId, items: [item] }),
    }).catch(() => {});
    setPrompts((prev) => [item, ...prev]);
    setCustomScriptLine('');
    setCurrentIdx(0);
  }

  async function exportDatasetZip() {
    const allTakes = Object.values(takesByPrompt).sort((a, b) => a.promptId.localeCompare(b.promptId));
    if (!allTakes.length) {
      setErrorMsg('Bạn chưa có bản thu nào để xuất Dataset ZIP.');
      return;
    }
    setExporting(true);
    setErrorMsg('');
    try {
      const enc = new TextEncoder();
      const zipEntries: Array<{ name: string; data: Uint8Array }> = [];
      const metadataLines: string[] = [];

      const anchorCandidate =
        allTakes.find(
          (t) =>
            t.category === 'bilingual_stem' &&
            !t.clipped &&
            t.durationSec >= 5.5 &&
            t.durationSec <= 12.5,
        ) ||
        allTakes.find((t) => !t.clipped && t.durationSec >= 5 && t.durationSec <= 13) ||
        allTakes[0];

      for (let i = 0; i < allTakes.length; i++) {
        const take = allTakes[i];
        let blob = take.wavBlob;
        if (!blob && take.cloudAudioUrl) {
          const r = await fetch(
            `/api/teacher/voice-studio/takes?voiceId=${encodeURIComponent(voiceId)}&promptId=${encodeURIComponent(take.promptId)}`,
          );
          if (r.ok) blob = await r.blob();
        }
        if (!blob) continue;

        const fileName = `wavs/utt_${String(i + 1).padStart(5, '0')}.wav`;
        const wavBytes = new Uint8Array(await blob.arrayBuffer());
        zipEntries.push({ name: fileName, data: wavBytes });
        const cleanTranscript = take.text.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
        metadataLines.push(`${fileName}|${cleanTranscript}`);

        if (take.promptId === anchorCandidate.promptId) {
          zipEntries.push({ name: 'ref_anchor.wav', data: wavBytes });
          zipEntries.push({ name: 'ref_anchor.txt', data: enc.encode(cleanTranscript) });
        }
      }

      zipEntries.push({
        name: 'metadata.csv',
        data: enc.encode(metadataLines.join('\n') + '\n'),
      });
      zipEntries.push({
        name: 'dataset_manifest.json',
        data: enc.encode(
          JSON.stringify(
            {
              format: 'F5-TTS & VieNeu-TTS Bilingual 48kHz PCM WAV (Maono PD200X Studio)',
              sampleRate: TARGET_SAMPLE_RATE,
              microphone: selectedDeviceObj?.label || 'Maono PD200X Dynamic Cardioid',
              highPassFilterHz: enableHighPass75Hz ? 75 : 0,
              totalClips: metadataLines.length,
              totalDurationSeconds: Number(stats.totalSec.toFixed(2)),
              totalDurationHours: Number((stats.totalSec / 3600).toFixed(3)),
              categorySeconds: stats.byCat,
              exportedAt: new Date().toISOString(),
            },
            null,
            2,
          ),
        ),
      });

      const zipBlob = await buildDatasetZipBlob(zipEntries);
      const dlUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = `roleflip-voice-dataset-${voiceId}-${metadataLines.length}clips.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 10_000);
      setStatusMsg(`Đã xuất gói dữ liệu (${metadataLines.length} bản thu).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đóng gói ZIP.');
    } finally {
      setExporting(false);
    }
  }

  const targetThreeHoursSec = 3 * 3600;
  const overallProgressPct = Math.min(100, Math.round((stats.totalSec / targetThreeHoursSec) * 100));

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      {/* 4 Isolated Admin Voice Studios Switcher */}
      <section
        className="panel"
        aria-label="Chọn một trong 4 Phòng thu giọng Fein độc lập"
        style={{ padding: 18, display: 'grid', gap: 12 }}
      >
        <div className="split" style={{ alignItems: 'center' }}>
          <div style={{ display: 'grid', gap: 2 }}>
            <strong style={{ fontSize: '1.02rem', color: '#0b3b66' }}>
              4 Phòng thu Giọng Fein Độc lập (Mỗi thành viên 1 Bộ dữ liệu &amp; 1 Giọng Fein riêng)
            </strong>
            <span className="fine">
              Đang thu tại: <strong>{activeProfile.studioLabel}</strong> ({activeProfile.primaryEmail}) · R2:{' '}
              <code>{activeProfile.r2DatasetPrefix}/</code>
            </span>
          </div>
          {stats.count > 0 && (
            <button
              type="button"
              className="btn small primary"
              disabled={publishingAnchor || recording}
              onClick={() => void publishAnchorForCurrentProfile(activeTake?.promptId)}
            >
              {publishingAnchor ? <Loader2 size={14} /> : <Sparkles size={14} />}
              Kích hoạt giọng Fein ({activeProfile.shortName})
            </button>
          )}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))',
            gap: 10,
          }}
        >
          {FEIN_VOICE_PROFILES.map((p) => {
            const sum = profilesSummary.find((s) => s.id === p.id);
            const active = p.id === voiceId;
            const clipCount = active ? stats.count : (sum?.clipCount ?? 0);
            const durSec = active ? stats.totalSec : (sum?.totalDurationSec ?? 0);
            const ready = p.id === 'minh' || Boolean(sum?.hasCustomVoiceReady) || clipCount > 0;
            return (
              <button
                key={p.id}
                type="button"
                disabled={recording || calibrating}
                onClick={() => {
                  if (p.id !== voiceId) {
                    previewAudioRef.current?.pause();
                    setStatusMsg('');
                    setErrorMsg('');
                    setCurrentIdx(0);
                    setVoiceId(p.id);
                  }
                }}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 14,
                  border: active ? '2px solid #0284c7' : '1px solid #cbd5e1',
                  background: active ? '#f0f9ff' : '#ffffff',
                  cursor: recording || calibrating ? 'not-allowed' : 'pointer',
                  display: 'grid',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <strong style={{ fontSize: '0.92rem', color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <UserRound size={14} color={active ? '#0284c7' : '#475569'} /> {p.fullName}
                  </strong>
                  <span
                    className="badge"
                    style={{
                      fontSize: '0.7rem',
                      background: ready ? '#dcfce7' : '#f1f5f9',
                      color: ready ? '#166534' : '#475569',
                    }}
                  >
                    {ready ? 'Giọng AI sẵn sàng' : 'Chờ thu mẫu'}
                  </span>
                </div>
                <span style={{ fontSize: '0.75rem', color: '#475569' }}>{p.primaryEmail}</span>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#0b3b66' }}>
                  {clipCount} câu · {formatHoursMinutes(durSec)}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <TrainedVoiceAuditionPanel voiceId={voiceId} />

      {/* Maono PD200X Hardware Lock, Gain Calibration & Studio Checklist */}
      <section
        className="panel"
        style={{
          padding: 20,
          display: 'grid',
          gap: 14,
          border: selectedMicClass.isMaonoPd200x ? '2px solid #0d9488' : '1px solid rgba(11,59,102,0.16)',
        }}
      >
        <div className="split" style={{ alignItems: 'center' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span
              className="badge"
              style={{
                background: selectedMicClass.isMaonoPd200x ? '#0d9488' : '#0f172a',
                color: '#ffffff',
              }}
            >
              {selectedMicClass.isMaonoPd200x ? '🎙️ Maono PD200X 48kHz' : '🎙️ Cấu hình micro'}
            </span>
            {activeStreamSpec && <span className="badge green">{activeStreamSpec}</span>}
            <span className="badge">
              <Cloud size={13} style={{ marginRight: 4 }} />
              {syncingCount > 0
                ? `Đang đồng bộ (${syncingCount})…`
                : cloudEnabled
                  ? `Đã đồng bộ ${stats.synced}/${stats.count} câu`
                  : `${stats.count} câu`}
            </span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn small"
              disabled={recording || calibrating}
              onClick={() => void refreshAudioDevices(true)}
            >
              <RefreshCw size={14} /> Quét micro
            </button>
            <button
              type="button"
              className="btn small primary"
              disabled={recording || calibrating}
              onClick={() => void runMaonoCalibration()}
            >
              {calibrating ? <Loader2 size={14} /> : <Sliders size={14} />}
              {calibrating
                ? calibPhase === 'silence'
                  ? 'Giữ im lặng (2s)…'
                  : 'Đọc câu mẫu (4s)…'
                : 'Kiểm tra âm lượng (6s)'}
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => setShowChecklist((v) => !v)}
            >
              {showChecklist ? 'Ẩn hướng dẫn' : 'Hướng dẫn thu âm'}
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: 12,
            alignItems: 'end',
          }}
        >
          <label className="field" style={{ margin: 0 }}>
            Thiết bị micro đầu vào
            <select
              value={selectedDeviceId}
              disabled={recording || calibrating}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
            >
              {micDevices.length === 0 ? (
                <option value="">Mặc định hệ thống (Bấm «Quét &amp; Khoá mic Maono PD200X»)</option>
              ) : (
                micDevices.map((d) => (
                  <option key={d.deviceId || d.label} value={d.deviceId}>
                    {/maono|pd200/i.test(d.label) ? `★ ${d.label} (Khuyên dùng)` : d.label}
                  </option>
                ))
              )}
            </select>
          </label>

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: '0.86rem',
              padding: '10px 12px',
              borderRadius: 10,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={enableHighPass75Hz}
              onChange={(e) => setEnableHighPass75Hz(e.target.checked)}
            />
            <span>
              Lọc ồn tần số thấp (&lt; 75 Hz)
            </span>
          </label>
        </div>

        {selectedMicClass.isBuiltInOrBluetoothWarning && (
          <div
            role="alert"
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: '#fffbeb',
              border: '1px solid #f59e0b',
              color: '#92400e',
              fontSize: '0.86rem',
              display: 'flex',
              gap: 8,
              alignItems: 'center',
            }}
          >
            <AlertTriangle size={18} />
            <span>
              <strong>Cảnh báo chọn nhầm Micro:</strong> Trình duyệt đang trỏ vào{' '}
              <code>{selectedDeviceObj?.label}</code> (mic tích hợp máy/Bluetooth), <strong>KHÔNG PHẢI Maono PD200X</strong>!
              Hãy cắm cáp USB-C của Maono PD200X và bấm <strong>«Quét &amp; Khoá mic Maono PD200X»</strong> ngay nhé.
            </span>
          </div>
        )}

        {calibReport && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: 12,
              background: calibReport.verdict === 'excellent' ? '#ecfdf5' : '#fff7ed',
              border: `1px solid ${calibReport.verdict === 'excellent' ? '#10b981' : '#f97316'}`,
              display: 'grid',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: '0.84rem', fontWeight: 700 }}>
              <span>Độ tĩnh phòng: {calibReport.noiseFloorDb} dBFS (Chuẩn &lt; -48 dBFS)</span>
              <span>Đỉnh giọng (Peak): {calibReport.voicePeakDb} dBFS (Chuẩn -16 đến -4 dBFS)</span>
              <span>Trung bình (RMS): {calibReport.voiceRmsDb} dBFS</span>
              <span>Tỷ số tín hiệu/nhiễu (SNR): {calibReport.snrDb} dB</span>
            </div>
            <div style={{ fontSize: '0.88rem', color: '#0f172a' }}>{calibReport.advice}</div>
          </div>
        )}

        {showChecklist && (
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 12,
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              fontSize: '0.84rem',
              lineHeight: 1.55,
              display: 'grid',
              gap: 6,
            }}
          >
            <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>
              🎯 6 Lưu ý Vàng cho Maono PD200X trước khi thu 3–6 giờ (Quyết định 90% độ giống người thật):
            </strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 8 }}>
              <div>
                <strong>1. Nói vào ĐỈNH MIC (End-Address), chếch góc 30–45°:</strong> Maono PD200X thu từ <em>đỉnh đầu có mút xốp</em> (không phải cạnh bên!). Đặt đầu mic cách miệng <strong>10–15 cm</strong>, xoay chếch 30° hướng vào khoé miệng để triệt tiêu 100% tiếng bụp gió khi đọc âm <code>P, B, Ph, T</code>.
              </div>
              <div>
                <strong>2. Tắt sạch hiệu ứng trong app Maono Link &amp; Windows:</strong> Nếu bạn cài <em>Maono Link</em>, hãy để chế độ <strong>Original / Flat</strong>, tắt hoàn toàn <em>Noise Reduction, Compressor, EQ</em>. Trong <em>Windows Sound → Recording → Maono PD200X</em>, chọn <code>24-bit, 48000 Hz</code> và chuyển <strong>Audio Enhancements = Off</strong>.
              </div>
              <div>
                <strong>3. Chỉnh núm xoay thông minh (Đèn Xanh dương ~ 70–80%):</strong> Nhấn vào núm xoay để vòng đèn chuyển sang <strong>Xanh dương (Mic Gain)</strong>, đặt mức khoảng hướng 2–3 giờ sao cho thanh VU bên dưới nhấp nháy ở vùng xanh lá (<code>-16</code> đến <code>-6 dBFS</code>), tuyệt đối không chạm vạch đỏ.
              </div>
              <div>
                <strong>4. Cắm tai nghe dây vào lỗ 3.5mm dưới đáy PD200X:</strong> Nghe kiểm âm trực tiếp không độ trễ (Zero-Latency) giúp bạn phát hiện ngay tiếng chép miệng, khô môi hay khoảng cách lệch khỏi mic.
              </div>
              <div>
                <strong>5. Kê khăn mềm dưới chân đế &amp; cẩn thận nút Mute cảm ứng:</strong> Nếu dùng chân đế để bàn đi kèm, hãy lót một tấm pad chuột dày hoặc khăn gấp dưới đế để không truyền tiếng gõ phím Space lên mic; tránh chạm tay gần nút Mute cảm ứng trên thân mic khi đang đọc.
              </div>
              <div>
                <strong>6. Giữ đồng nhất màu giọng &amp; uống nước ấm mỗi 25 phút:</strong> Chia 3–6 giờ thành các phiên 40–50 phút; đọc giọng giảng bài đĩnh đạc, tròn vành rõ chữ cả từ tiếng Việt lẫn thuật ngữ tiếng Anh (Code-switching).
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Progress Dashboard */}
      <section className="panel" style={{ padding: 20, display: 'grid', gap: 14 }}>
        <div className="split">
          <div>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 700 }}>
              Tiến độ thu âm: {formatHoursMinutes(stats.totalSec)} ({stats.count} câu)
            </h2>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {stats.count > stats.synced && (
              <button
                type="button"
                className="btn"
                disabled={syncingCount > 0}
                onClick={() => void syncAllUnsyncedTakes()}
              >
                <Cloud size={16} /> Đồng bộ ({stats.count - stats.synced})
              </button>
            )}
            <button
              type="button"
              className="btn primary"
              disabled={exporting || stats.count === 0}
              onClick={() => void exportDatasetZip()}
            >
              {exporting ? <Loader2 size={16} /> : <Download size={16} />}
              {exporting ? 'Đang đóng gói…' : `Xuất .ZIP (${stats.count} câu)`}
            </button>
          </div>
        </div>

        <div className="sd-progress-bar" title={`${overallProgressPct}% mốc 3 giờ`}>
          <i style={{ width: `${Math.max(2, overallProgressPct)}%` }} />
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))',
            gap: 10,
          }}
        >
          {(Object.keys(VOICE_CATEGORY_META) as VoicePromptCategory[]).map((cat) => {
            const meta = VOICE_CATEGORY_META[cat];
            const catSec = stats.byCat[cat] || 0;
            const catGoalSec = meta.fixedGoalSeconds ?? (targetThreeHoursSec * meta.targetSharePct) / 100;
            const pct = Math.min(100, Math.round((catSec / catGoalSec) * 100));
            return (
              <div
                key={cat}
                style={{
                  border: filterCat === cat ? `2px solid ${meta.badgeColor}` : '1px solid rgba(11,59,102,0.12)',
                  borderRadius: 12,
                  padding: '10px 12px',
                  background: '#ffffff',
                  display: 'grid',
                  gap: 6,
                  cursor: 'pointer',
                }}
                onClick={() => {
                  if (recording) return;
                  setFilterCat(filterCat === cat ? 'all' : cat);
                  setCurrentIdx(0);
                }}
              >
                <div style={{ fontSize: '0.79rem', fontWeight: 700, color: meta.badgeColor }}>
                  {meta.label}
                </div>
                <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                  {formatHoursMinutes(catSec)} / {Math.round(catGoalSec / 60)}p ({pct}%) ·{' '}
                  <span className="fine">Sẵn {promptCountByCat[cat] || 0} câu</span>
                </div>
                <button
                  type="button"
                  className="btn small"
                  disabled={expanding}
                  onClick={(e) => {
                    e.stopPropagation();
                    void generateMorePrompts(cat);
                  }}
                >
                  <Sparkles size={13} /> +{expandBatchCount} câu mới
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {errorMsg && (
        <p className="error" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <AlertTriangle size={16} /> {errorMsg}
        </p>
      )}
      {statusMsg && (
        <p className="notice" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <CheckCircle2 size={16} /> {statusMsg}
        </p>
      )}

      {/* Main Teleprompter Stage */}
      {activePrompt && (
        <section
          className="panel"
          style={{
            padding: 26,
            display: 'grid',
            gap: 18,
            border: recording ? '2px solid #e11d48' : undefined,
          }}
        >
          <div className="split">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span
                className="badge"
                style={{
                  background: VOICE_CATEGORY_META[activePrompt.category].badgeColor,
                  color: '#ffffff',
                }}
              >
                {VOICE_CATEGORY_META[activePrompt.category].label}
              </span>
              <span className="fine">
                Câu {currentIdx + 1} / {filteredPrompts.length}
              </span>
              {activeTake && (
                <span className="badge green">
                  ✓ Đã thu ({activeTake.durationSec}s)
                </span>
              )}
            </div>

            <div className="actions">
              <button
                type="button"
                className="btn small"
                disabled={currentIdx <= 0 || recording}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              >
                ← Câu trước
              </button>
              <button
                type="button"
                className="btn small"
                disabled={currentIdx >= filteredPrompts.length - 1 || recording}
                onClick={() => setCurrentIdx((i) => Math.min(filteredPrompts.length - 1, i + 1))}
              >
                Câu tiếp →
              </button>
              <button
                type="button"
                className="btn small"
                disabled={recording}
                onClick={() => {
                  const nextUntaken = filteredPrompts.findIndex((p) => !takesByPrompt[p.id]);
                  if (nextUntaken >= 0) setCurrentIdx(nextUntaken);
                }}
              >
                Tới câu chưa thu
              </button>
            </div>
          </div>

          <div
            style={{
              padding: '26px 28px',
              borderRadius: 16,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: 'clamp(1.22rem, 2.1vw, 1.54rem)',
              lineHeight: 1.62,
              fontWeight: 600,
              color: '#0f172a',
              letterSpacing: '-0.01em',
            }}
          >
            {activePrompt.text}
          </div>

          <p className="fine" style={{ margin: 0 }}>
            💡 <strong>Gợi ý đọc:</strong>{' '}
            {activePrompt.tip || VOICE_CATEGORY_META[activePrompt.category].guide}
          </p>

          {/* Live dBFS Broadcast VU Meter with Sweet Spot (-18 to -6 dBFS) */}
          <div style={{ display: 'grid', gap: 6 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                fontSize: '0.79rem',
                color: '#475569',
              }}
            >
              <span>
                {recording
                  ? `🔴 Đang thu (${recSeconds.toFixed(1)}s) · ${livePeakDb} dBFS · Phím B: quay lại từ 0s`
                  : 'Space: Bắt đầu / Dừng · B: Quay lại từ 0s · P: Nghe lại'}
              </span>
              {livePeakClipped && (
                <strong style={{ color: '#dc2626' }}>
                  ⚠ Vỡ tiếng (Clipping ≥ 0 dBFS) — vặn giảm nhẹ núm Xanh dương trên PD200X!
                </strong>
              )}
            </div>
            <div
              style={{
                position: 'relative',
                height: 12,
                borderRadius: 999,
                background: '#e2e8f0',
                overflow: 'hidden',
              }}
            >
              {/* Sweet spot marker (-18 dBFS = 70% to -6 dBFS = 90% on -60..0 scale) */}
              <div
                title="Vùng âm lượng Vàng (-18 dBFS đến -6 dBFS)"
                style={{
                  position: 'absolute',
                  left: '70%',
                  width: '20%',
                  top: 0,
                  bottom: 0,
                  background: 'rgba(16, 185, 129, 0.22)',
                  borderLeft: '1px dashed #059669',
                  borderRight: '1px dashed #059669',
                  pointerEvents: 'none',
                }}
              />
              <div
                style={{
                  width: `${vuPct}%`,
                  height: '100%',
                  background: livePeakClipped ? '#dc2626' : vuPct > 92 ? '#f59e0b' : '#10b981',
                  transition: 'width 55ms linear',
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            {!recording ? (
              <button
                type="button"
                className="btn primary"
                style={{ minHeight: 50, paddingInline: 22, fontSize: '0.96rem' }}
                disabled={calibrating}
                onClick={() => (activeTake ? resetAndRerecordCurrent() : void startRecording())}
              >
                <Mic size={17} /> {activeTake ? 'Reset 0s & Quay lại câu này (B / Space)' : 'Bắt đầu thu (Space)'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn primary"
                  style={{ background: '#e11d48', minHeight: 50, paddingInline: 22, fontSize: '0.96rem' }}
                  onClick={() => void stopRecordingAndSave(true)}
                >
                  <Square size={15} fill="currentColor" /> Dừng &amp; Qua câu tiếp (Space)
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{
                    minHeight: 50,
                    borderColor: '#0284c7',
                    background: '#f0f9ff',
                    color: '#0b3b66',
                    fontWeight: 700,
                  }}
                  onClick={resetAndRerecordCurrent}
                >
                  <RotateCcw size={15} /> Reset 0.0s &amp; Quay lại câu này (B)
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: 50 }}
                  onClick={() => void stopRecordingAndSave(false)}
                >
                  <Pause size={15} /> Dừng &amp; Giữ ở câu này
                </button>
              </>
            )}

            {activeTake && !recording && (
              <>
                <button type="button" className="btn" onClick={playActiveTake}>
                  <Volume2 size={15} /> Nghe lại ({activeTake.durationSec}s · P)
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={publishingAnchor}
                  onClick={() => void publishAnchorForCurrentProfile(activeTake.promptId)}
                >
                  <Sparkles size={14} /> Dùng câu này làm mẫu giọng Fein ({activeProfile.shortName})
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => {
                    const pid = activePrompt.id;
                    void idbDeleteTake(pid, voiceId);
                    void fetch(
                      `/api/teacher/voice-studio/takes?voiceId=${encodeURIComponent(voiceId)}&promptId=${encodeURIComponent(pid)}`,
                      {
                        method: 'DELETE',
                      },
                    ).catch(() => {});
                    setTakesByPrompt((prev) => {
                      const next = { ...prev };
                      delete next[pid];
                      return next;
                    });
                  }}
                >
                  <Trash2 size={14} /> Xoá bản thu này
                </button>
              </>
            )}
          </div>
        </section>
      )}

      {/* Custom Domain Prompt Generator & Manual Line Adder */}
      <div className="two-col">
        <div className="panel fields">
          <h3>Sinh thêm câu theo chuyên ngành</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, alignItems: 'end' }}>
            <label className="field" style={{ margin: 0 }}>
              Chuyên ngành / Học phần
              <input
                value={expandDomain}
                onChange={(e) => setExpandDomain(e.target.value)}
                placeholder="VD: Computer Science, AI, Linear Algebra…"
              />
            </label>
            <label className="field" style={{ margin: 0 }}>
              Số câu
              <select
                value={expandBatchCount}
                onChange={(e) => setExpandBatchCount(Number(e.target.value) || 150)}
              >
                <option value={50}>50 câu</option>
                <option value={150}>150 câu</option>
                <option value={300}>300 câu</option>
              </select>
            </label>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {(Object.keys(VOICE_CATEGORY_META) as VoicePromptCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                className="btn small"
                disabled={expanding}
                onClick={() => void generateMorePrompts(cat)}
              >
                {expanding ? <Loader2 size={13} /> : <Sparkles size={13} />}
                +{expandBatchCount} câu {VOICE_CATEGORY_META[cat].label}
              </button>
            ))}
          </div>
        </div>

        <form className="panel fields" onSubmit={(e) => void addManualPrompt(e)}>
          <h3>Thêm câu tự soạn</h3>
          <label className="field">
            Nội dung câu muốn thu
            <input
              value={customScriptLine}
              onChange={(e) => setCustomScriptLine(e.target.value)}
              placeholder="Nhập câu cần thu âm…"
            />
          </label>
          <button type="submit" className="btn" disabled={customScriptLine.trim().length < 10}>
            <Plus size={15} /> Thêm câu
          </button>
        </form>
      </div>
    </div>
  );
}
