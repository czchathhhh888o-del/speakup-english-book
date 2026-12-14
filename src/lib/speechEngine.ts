export type NaturalVoiceId = 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr' | 'Puck';
export type SpeechEngineMode = 'natural' | 'device';

export interface NaturalVoiceOption {
  id: NaturalVoiceId;
  label: string;
  romanSubtitle: string;
  tag: string;
}

export const NATURAL_VOICE_OPTIONS: NaturalVoiceOption[] = [
  {
    id: 'Charon',
    label: 'Hamza (UK Teacher)',
    romanSubtitle: 'Gehri, saaf aur real insani British aawaz — har lafz bilkul wazeh',
    tag: 'Best Default',
  },
  {
    id: 'Kore',
    label: 'Ayesha (US Teacher)',
    romanSubtitle: 'Naram, saaf aur real teacher jaisi natural American aawaz',
    tag: 'Clear Female',
  },
  {
    id: 'Fenrir',
    label: 'Tariq (Story Narrator)',
    romanSubtitle: 'Pur-sukoon aur barpoor UK aawaz — lambi stories sunne ke liye behtareen',
    tag: 'Real Stories',
  },
  {
    id: 'Zephyr',
    label: 'Sana (Gentle Tutor)',
    romanSubtitle: 'Aahista aur pyari natural US aawaz — beginners ke liye aasaan',
    tag: 'Soft Pace',
  },
  {
    id: 'Puck',
    label: 'Bilal (Friend Chat)',
    romanSubtitle: 'Dostana aur rozmarra guftagu jaisi natural Australian bol-chaal aawaz',
    tag: 'Casual Chat',
  },
];

export interface SpeechPlaybackState {
  status: 'idle' | 'loading' | 'playing';
  activeText: string;
  usingFallback: boolean;
  errorNotice: string | null;
}

const STORAGE_VOICE_ID = 'lafz_kitab_natural_voice_v1';
const STORAGE_ENGINE_MODE = 'lafz_kitab_speech_mode_v1';

const VALID_VOICE_IDS = new Set<NaturalVoiceId>(['Charon', 'Kore', 'Fenrir', 'Zephyr', 'Puck']);

let audioCtx: AudioContext | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activeFetchController: AbortController | null = null;
let playbackToken = 0;

// In-memory WAV ArrayBuffer cache so tapped words/sentences replay instantly
const clientAudioCache = new Map<string, ArrayBuffer>();
const CLIENT_CACHE_MAX = 90;

let currentState: SpeechPlaybackState = {
  status: 'idle',
  activeText: '',
  usingFallback: false,
  errorNotice: null,
};

const stateListeners = new Set<(state: SpeechPlaybackState) => void>();

function emitState(partial: Partial<SpeechPlaybackState>): void {
  currentState = { ...currentState, ...partial };
  for (const listener of stateListeners) {
    listener(currentState);
  }
}

export function getSpeechState(): SpeechPlaybackState {
  return currentState;
}

export function subscribeSpeechState(
  listener: (state: SpeechPlaybackState) => void
): () => void {
  stateListeners.add(listener);
  listener(currentState);
  return () => {
    stateListeners.delete(listener);
  };
}

export function getSelectedVoiceId(): NaturalVoiceId {
  try {
    const raw = window.localStorage.getItem(STORAGE_VOICE_ID);
    if (raw && VALID_VOICE_IDS.has(raw as NaturalVoiceId)) {
      return raw as NaturalVoiceId;
    }
  } catch {
    // ignore
  }
  return 'Charon';
}

export function setSelectedVoiceId(voiceId: NaturalVoiceId): void {
  try {
    window.localStorage.setItem(STORAGE_VOICE_ID, voiceId);
  } catch {
    // ignore
  }
}

export function getSpeechEngineMode(): SpeechEngineMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_ENGINE_MODE);
    if (raw === 'device' || raw === 'natural') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'natural';
}

export function setSpeechEngineMode(mode: SpeechEngineMode): void {
  try {
    window.localStorage.setItem(STORAGE_ENGINE_MODE, mode);
  } catch {
    // ignore
  }
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function splitSpeechChunks(input: string, maxLen = 170): string[] {
  const normalized = input.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxLen) return [normalized];

  const sentences = normalized.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let buffer = '';

  for (const sentence of sentences) {
    if (!sentence) continue;
    if (sentence.length > maxLen) {
      if (buffer) {
        chunks.push(buffer.trim());
        buffer = '';
      }
      // Break overly long sentences at commas or spaces
      const words = sentence.split(' ');
      let part = '';
      for (const word of words) {
        if ((part + ' ' + word).trim().length > maxLen && part) {
          chunks.push(part.trim());
          part = word;
        } else {
          part = part ? `${part} ${word}` : word;
        }
      }
      if (part) chunks.push(part.trim());
      continue;
    }

    if ((buffer + ' ' + sentence).trim().length > maxLen && buffer) {
      chunks.push(buffer.trim());
      buffer = sentence;
    } else {
      buffer = buffer ? `${buffer} ${sentence}` : sentence;
    }
  }

  if (buffer) {
    chunks.push(buffer.trim());
  }
  return chunks;
}

function storeAudioInCache(key: string, buffer: ArrayBuffer): void {
  clientAudioCache.set(key, buffer);
  if (clientAudioCache.size > CLIENT_CACHE_MAX) {
    const oldest = clientAudioCache.keys().next().value;
    if (oldest) clientAudioCache.delete(oldest);
  }
}

async function fetchNaturalTtsBuffer(
  text: string,
  voiceName: NaturalVoiceId,
  rate: 0.75 | 1,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const cacheKey = `${voiceName}|${rate}|${text}`;
  const cached = clientAudioCache.get(cacheKey);
  if (cached) {
    clientAudioCache.delete(cacheKey);
    clientAudioCache.set(cacheKey, cached);
    return cached;
  }

  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voiceName, rate }),
    signal,
  });

  if (!res.ok) {
    let errMsg = 'Natural voice temporary issue.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) errMsg = json.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(errMsg);
  }

  const arrayBuffer = await res.arrayBuffer();
  storeAudioInCache(cacheKey, arrayBuffer);
  return arrayBuffer;
}

function playArrayBufferWithContext(
  ctx: AudioContext,
  audioBuffer: ArrayBuffer,
  token: number,
  rate: 0.75 | 1
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (token !== playbackToken) {
      resolve();
      return;
    }

    // Clone buffer before decodeAudioData because decode detaches the passed ArrayBuffer
    const cloned = audioBuffer.slice(0);
    ctx
      .decodeAudioData(cloned)
      .then((decoded) => {
        if (token !== playbackToken) {
          resolve();
          return;
        }
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }

        const source = ctx.createBufferSource();
        source.buffer = decoded;
        // Slightly slow down natural voice when student selects Slow 0.75x clarity mode
        source.playbackRate.value = rate === 0.75 ? 0.84 : 1;
        source.connect(ctx.destination);
        activeBufferSource = source;

        source.onended = () => {
          if (activeBufferSource === source) {
            activeBufferSource = null;
          }
          resolve();
        };
        source.start(0);
      })
      .catch((err) => {
        reject(err);
      });
  });
}

function pickBestDeviceVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  if (englishVoices.length === 0) return undefined;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const name = v.name.toLowerCase();
    let score = 0;
    if (name.includes('natural')) score += 60;
    if (name.includes('neural')) score += 55;
    if (name.includes('google us english') || name.includes('google uk english')) score += 45;
    if (name.includes('samantha') || name.includes('daniel') || name.includes('karen') || name.includes('serena')) score += 40;
    if (name.includes('enhanced') || name.includes('premium')) score += 35;
    if (!v.localService) score += 15;
    if (v.lang.startsWith('en-US') || v.lang.startsWith('en-GB')) score += 10;
    if (name.includes('espeak') || name.includes('compact')) score -= 50;
    return score;
  };

  return [...englishVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
}

function speakViaDeviceFallback(
  text: string,
  rate: 0.75 | 1,
  token: number,
  notice: string | null,
  onEnd?: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    emitState({ status: 'idle', activeText: '', usingFallback: true, errorNotice: notice });
    onEnd?.();
    return;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const preferred = pickBestDeviceVoice(voices);
    if (preferred) {
      utterance.voice = preferred;
    }
    utterance.lang = preferred?.lang || 'en-US';
    utterance.rate = rate;
    utterance.pitch = 1;

    emitState({
      status: 'playing',
      activeText: text,
      usingFallback: true,
      errorNotice: notice,
    });

    utterance.onend = () => {
      if (token === playbackToken) {
        emitState({ status: 'idle', activeText: '', usingFallback: false });
      }
      onEnd?.();
    };
    utterance.onerror = () => {
      if (token === playbackToken) {
        emitState({ status: 'idle', activeText: '', usingFallback: false });
      }
      onEnd?.();
    };
    window.speechSynthesis.speak(utterance);
  } catch {
    if (token === playbackToken) {
      emitState({ status: 'idle', activeText: '', usingFallback: false });
    }
    onEnd?.();
  }
}

export function stopSpeaking(): void {
  playbackToken += 1;

  if (activeFetchController) {
    activeFetchController.abort();
    activeFetchController = null;
  }

  if (activeBufferSource) {
    try {
      activeBufferSource.onended = null;
      activeBufferSource.stop();
    } catch {
      // ignore already stopped source
    }
    activeBufferSource = null;
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }

  emitState({
    status: 'idle',
    activeText: '',
    usingFallback: false,
  });
}

export function speakEnglish(text: string, rate: 0.75 | 1 = 1, onEnd?: () => void): void {
  const cleanText = text.replace(/\s+/g, ' ').trim();
  if (!cleanText || typeof window === 'undefined') {
    onEnd?.();
    return;
  }

  // Cancel any ongoing playback immediately
  stopSpeaking();
  const token = playbackToken;

  const mode = getSpeechEngineMode();
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  if (mode === 'device' || !isOnline) {
    const notice = !isOnline
      ? 'Internet band hai — offline device voice chal rahi hai.'
      : null;
    speakViaDeviceFallback(cleanText, rate, token, notice, onEnd);
    return;
  }

  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    speakViaDeviceFallback(cleanText, rate, token, null, onEnd);
    return;
  }

  const voiceId = getSelectedVoiceId();
  const chunks = splitSpeechChunks(cleanText, 170);
  if (chunks.length === 0) {
    onEnd?.();
    return;
  }

  const controller = new AbortController();
  activeFetchController = controller;

  emitState({
    status: 'loading',
    activeText: cleanText,
    usingFallback: false,
    errorNotice: null,
  });

  void (async () => {
    try {
      let nextPromise: Promise<ArrayBuffer> | null = fetchNaturalTtsBuffer(
        chunks[0],
        voiceId,
        rate,
        controller.signal
      );

      for (let i = 0; i < chunks.length; i++) {
        if (token !== playbackToken || !nextPromise) return;

        const audioBuffer = await nextPromise;
        if (token !== playbackToken) return;

        // Immediately pre-fetch the next chunk in parallel while this chunk plays
        nextPromise =
          i + 1 < chunks.length
            ? fetchNaturalTtsBuffer(chunks[i + 1], voiceId, rate, controller.signal).catch(
                () => null as unknown as ArrayBuffer
              )
            : null;

        emitState({
          status: 'playing',
          activeText: chunks[i],
          usingFallback: false,
          errorNotice: null,
        });

        await playArrayBufferWithContext(ctx, audioBuffer, token, rate);
        if (token !== playbackToken) return;
      }

      if (token === playbackToken) {
        activeFetchController = null;
        emitState({
          status: 'idle',
          activeText: '',
          usingFallback: false,
          errorNotice: null,
        });
        onEnd?.();
      }
    } catch {
      if (token !== playbackToken || controller.signal.aborted) {
        return;
      }
      activeFetchController = null;
      speakViaDeviceFallback(
        cleanText,
        rate,
        token,
        'Offline device voice chal rahi hai.',
        onEnd
      );
    }
  })();
}

/**
 * Synthesizes a subtle, crisp paper page-turn sound using Web Audio API
 * so swiping pages feels like turning a real book page without external audio files.
 */
export function playPageTurnSound(): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    const duration = 0.14;
    const sampleRate = ctx.sampleRate;
    const bufferSize = Math.floor(sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < bufferSize; i++) {
      const t = i / bufferSize;
      const envelope = Math.sin(Math.PI * t) * (1 - t * 0.45);
      data[i] = (Math.random() * 2 - 1) * envelope * 0.12;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(2900, ctx.currentTime + duration);
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.28, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();
  } catch {
    // Ignore audio context restrictions
  }
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function startEnglishSpeechCheck(handlers: {
  onTranscript: (transcript: string, isFinal: boolean) => void;
  onError: (reasonRoman: string) => void;
  onEnd: () => void;
}): () => void {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    handlers.onError(
      'Is browser mein live microphone check available nahi hai. Chrome ya Edge browser use karein, ya Audio sun kar saath-saath bolein.'
    );
    handlers.onEnd();
    return () => {};
  }

  try {
    stopSpeaking();
    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    recognition.onresult = (event) => {
      let full = '';
      let isFinal = false;
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        full += res[0]?.transcript || '';
        if (res.isFinal) isFinal = true;
      }
      handlers.onTranscript(full.trim(), isFinal);
    };

    recognition.onerror = (ev) => {
      const err = ev?.error || 'unknown';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        handlers.onError(
          'Microphone ki ijazat (permission) band hai. Browser address bar mein mic allow karein.'
        );
      } else if (err === 'no-speech') {
        handlers.onError('Aawaz sunai nahi di. Mic ke qareeb thoda saaf bolein.');
      } else {
        handlers.onError('Mic check mein rukawat aayi — dobara koshish karein.');
      }
    };

    recognition.onend = () => {
      handlers.onEnd();
    };

    recognition.start();
    return () => {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    };
  } catch {
    handlers.onError('Microphone shuru nahi ho saka. Dobara try karein.');
    handlers.onEnd();
    return () => {};
  }
}

export interface SpokenComparisonResult {
  accuracy: number;
  wordMatches: Array<{ targetWord: string; matched: boolean }>;
  feedbackRoman: string;
}

function normalizeForMatch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function compareSpokenSentence(
  targetEnglish: string,
  spokenText: string
): SpokenComparisonResult {
  const targetDisplayWords = targetEnglish.trim().split(/\s+/).filter(Boolean);
  const spokenTokens = normalizeForMatch(spokenText);
  const spokenSet = new Set(spokenTokens);

  let matchedCount = 0;
  const wordMatches = targetDisplayWords.map((raw) => {
    const clean = normalizeForMatch(raw)[0] || '';
    const matched = clean ? spokenSet.has(clean) : true;
    if (matched) matchedCount++;
    return { targetWord: raw, matched };
  });

  const accuracy =
    targetDisplayWords.length > 0
      ? Math.round((matchedCount / targetDisplayWords.length) * 100)
      : 0;

  let feedbackRoman = '';
  if (accuracy >= 85) {
    feedbackRoman = 'Zabardast! Aapka talaffuz aur poora jumla bilkul saaf aur sahi raha.';
  } else if (accuracy >= 55) {
    feedbackRoman =
      'Achhi koshish! Jo lafz peele/laal mein hain unhein 0.75x slow audio mein sun kar dobara bolein.';
  } else {
    feedbackRoman =
      'Koi baat nahi — pehle "Slow 0.75x" aawaz sunein, phir aahista-aahista saath bolein.';
  }

  return { accuracy, wordMatches, feedbackRoman };
}
