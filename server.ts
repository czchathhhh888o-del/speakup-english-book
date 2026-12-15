import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { buildProjectZipBuffer } from './server/exportZip.ts';
import {
  downloadGitHubApkFromArtifact,
  getGitHubApkBuildStatus,
  prepareGitHubRepo,
  pushProjectToGitHub,
  type GitHubPrepResult,
} from './server/githubPush.ts';
import { getOrCreateSigningInfo } from './server/keystoreManager.ts';
import { attachMovieRoutes } from './server/movieRoutes.ts';
import { attachSpeakerRoomServer } from './server/speakerRooms.ts';

const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.set('trust proxy', 1);
app.use('/api', (req: Request, res: Response, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});
app.use(express.json({ limit: '20mb' }));

const ANDROID_PACKAGE_NAME =
  (process.env.ANDROID_PACKAGE_NAME || 'com.lafzkitab.book').trim() || 'com.lafzkitab.book';

function getAndroidFingerprints(): string[] {
  const raw = (process.env.ANDROID_SHA256_FINGERPRINT || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter((item) => /^[A-F0-9]{2}(:[A-F0-9]{2}){31}$/.test(item));
}

app.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
  const fingerprints = getAndroidFingerprints();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-cache');
  res.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: ANDROID_PACKAGE_NAME,
        sha256_cert_fingerprints:
          fingerprints.length > 0
            ? fingerprints
            : ['REPLACE_WITH_YOUR_PLAY_CONSOLE_OR_KEYSTORE_SHA256_FINGERPRINT'],
      },
    },
  ]);
});

app.get('/api/health', (_req: Request, res: Response) => {
  const fingerprints = getAndroidFingerprints();
  res.json({
    ok: true,
    backend: 'firebase-firestore',
    twa: {
      packageName: ANDROID_PACKAGE_NAME,
      assetLinksConfigured: fingerprints.length > 0,
      fingerprintCount: fingerprints.length,
    },
  });
});

app.get('/api/android-signing-info', (_req: Request, res: Response) => {
  try {
    const info = getOrCreateSigningInfo(process.cwd());
    res.json({
      packageName: ANDROID_PACKAGE_NAME,
      sha1: info.sha1,
      sha256: info.sha256,
    });
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error ? err.message : 'Unable to read signing info.',
    });
  }
});

app.get('/api/export-project-zip', (_req: Request, res: Response) => {
  try {
    const zipBuffer = buildProjectZipBuffer(process.cwd());
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="SpeakUp-Android.zip"'
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to package project ZIP.',
    });
  }
});

app.post('/api/github-prep', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      token?: unknown;
      repoName?: unknown;
      isPrivate?: unknown;
    };
    const token = typeof body.token === 'string' ? body.token : '';
    const repoName = typeof body.repoName === 'string' ? body.repoName : 'speakup-english-book';
    const isPrivate = Boolean(body.isPrivate);

    if (!token.trim()) {
      res.status(400).json({ error: 'GitHub token is required.' });
      return;
    }

    const prep = await prepareGitHubRepo({
      token,
      repoName,
      isPrivate,
      rootDir: process.cwd(),
    });
    res.json(prep);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Failed to verify GitHub token and repository.',
    });
  }
});

app.post('/api/push-to-github', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      token?: unknown;
      repoName?: unknown;
      isPrivate?: unknown;
      prep?: unknown;
    };
    const token = typeof body.token === 'string' ? body.token : '';
    const repoName = typeof body.repoName === 'string' ? body.repoName : 'speakup-english-book';
    const isPrivate = Boolean(body.isPrivate);
    const prep =
      body.prep && typeof body.prep === 'object'
        ? (body.prep as GitHubPrepResult)
        : undefined;

    if (!token.trim()) {
      res.status(400).json({ error: 'GitHub token is required.' });
      return;
    }

    const result = await pushProjectToGitHub({
      token,
      repoName,
      isPrivate,
      rootDir: process.cwd(),
      prep,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Failed to push project to GitHub.',
    });
  }
});

app.post('/api/github-apk-status', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      token?: unknown;
      owner?: unknown;
      repo?: unknown;
    };
    const token = typeof body.token === 'string' ? body.token : '';
    const owner = typeof body.owner === 'string' ? body.owner : '';
    const repo = typeof body.repo === 'string' ? body.repo : '';

    const status = await getGitHubApkBuildStatus({ token, owner, repo });
    res.json(status);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Unable to fetch GitHub APK build status.',
    });
  }
});

app.post('/api/github-apk-download', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      token?: unknown;
      owner?: unknown;
      repo?: unknown;
      artifactId?: unknown;
    };
    const token = typeof body.token === 'string' ? body.token : '';
    const owner = typeof body.owner === 'string' ? body.owner : '';
    const repo = typeof body.repo === 'string' ? body.repo : '';
    const artifactId = Number(body.artifactId);

    if (!token.trim() || !owner.trim() || !repo.trim() || !Number.isFinite(artifactId)) {
      res.status(400).json({ error: 'Missing GitHub download parameters.' });
      return;
    }

    const file = await downloadGitHubApkFromArtifact({
      token,
      owner,
      repo,
      artifactId,
    });

    res.setHeader(
      'Content-Type',
      file.isZipFallback ? 'application/zip' : 'application/vnd.android.package-archive'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(file.buffer.length));
    res.send(file.buffer);
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : 'Failed to download APK from GitHub.',
    });
  }
});

app.post('/api/translate', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      text?: unknown;
      targetLang?: unknown;
    };
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    const rawLang = typeof body.targetLang === 'string' ? body.targetLang.trim() : 'en';

    if (!rawText) {
      res.status(400).json({ error: 'Text is required.' });
      return;
    }
    if (!/^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(rawLang)) {
      res.status(400).json({ error: 'Invalid target language code.' });
      return;
    }

    const clipped = rawText.slice(0, 3000);
    let translatedText = '';
    let detectedLang = 'auto';

    // 1. Try Google GTX endpoint
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(rawLang)}&dt=t&q=${encodeURIComponent(clipped)}`;
      const upstream = await fetch(url, {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(6000),
      });
      if (upstream.ok) {
        const data = (await upstream.json()) as unknown;
        if (Array.isArray(data)) {
          if (Array.isArray(data[0])) {
            const parts: string[] = [];
            for (const chunk of data[0]) {
              if (Array.isArray(chunk) && typeof chunk[0] === 'string') {
                parts.push(chunk[0]);
              }
            }
            if (parts.length > 0) translatedText = parts.join('');
          }
          if (typeof data[2] === 'string') {
            detectedLang = data[2];
          }
        }
      }
    } catch {
      // Fall through to secondary translation provider
    }

    // 2. Automatic fallback via MyMemory API (when GTX is rate-limited or unreachable)
    if (!translatedText) {
      const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clipped.slice(0, 500))}&langpair=${encodeURIComponent(`Autodetect|${rawLang}`)}`;
      const mmRes = await fetch(mmUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(7000),
      });
      if (mmRes.ok) {
        const mmData = (await mmRes.json()) as {
          responseData?: { translatedText?: string; detectedLanguage?: string };
        };
        if (mmData.responseData?.translatedText) {
          translatedText = mmData.responseData.translatedText;
          if (mmData.responseData.detectedLanguage) {
            detectedLang = mmData.responseData.detectedLanguage;
          }
        }
      }
    }

    if (!translatedText) {
      res.status(502).json({ error: 'Translation service unavailable.' });
      return;
    }

    res.json({
      translatedText,
      detectedLang,
      targetLang: rawLang,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Translation failed.',
    });
  }
});

app.post('/api/shadow/contact', async (req: Request, res: Response) => {
  try {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'Gemini API key is not configured in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body || {}) as {
      contactId?: unknown;
      message?: unknown;
      history?: unknown;
      gameState?: {
        cash?: number;
        wantedStars?: number;
        hp?: number;
        carName?: string;
        completedMissions?: number;
      };
    };

    const contactId = typeof body.contactId === 'string' ? body.contactId : 'vikram';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 500) : '';
    if (!message) {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }

    const personas: Record<string, string> = {
      vikram:
        'You are Vikram "Ghost", a sharp, street-smart undercover informant in Shadow City. Speak naturally in a crisp mix of Roman Urdu and English (matching whichever language the player uses). You know police patrol routes, syndicate cash drops, and street shortcuts.',
      zara:
        'You are Agent Zara, an encrypted police-band hacker & handler inside Shadow City. Speak concisely, smartly, matching Roman Urdu or English from the player. You can offer high-paying covert intel runs or advise on losing wanted heat.',
      malik:
        'You are Don Malik, a notorious underground syndicate boss in Shadow City. Speak with calm authority, matching Roman Urdu or English from the player. You respect bold drivers and offer risky high-stakes smuggling runs.',
    };

    const state = body.gameState || {};
    const systemInstruction = `${personas[contactId] || personas.vikram}
Current player telemetry: Cash=$${Number(state.cash ?? 0)}, WantedStars=${Number(state.wantedStars ?? 0)}/5, Vehicle=${String(state.carName || 'Shadow Coupe')}, Hull=${Number(state.hp ?? 100)}%, CompletedRuns=${Number(state.completedMissions ?? 0)}.
Keep replies punchy (2-3 sentences max) so the player can read fast while driving.
If the player asks for a job/mission/kaam/cash, set action="offer_mission". If the player asks to clear police/heat/stars/bribe and has enough cash ($250+), set action="clear_heat". Otherwise set action="none".`;

    const historyLines = Array.isArray(body.history)
      ? body.history
          .slice(-6)
          .map((m: unknown) => {
            const item = m as { role?: unknown; text?: unknown };
            return `${item.role === 'user' ? 'Player' : 'Contact'}: ${String(item.text || '').slice(0, 200)}`;
          })
          .join('\n')
      : '';

    const prompt = historyLines ? `${historyLines}\nPlayer: ${message}` : `Player: ${message}`;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: {
              type: Type.STRING,
              description: 'In-character short reply to the driver.',
            },
            action: {
              type: Type.STRING,
              description: 'One of: none, offer_mission, clear_heat',
            },
            missionTitle: {
              type: Type.STRING,
              description: 'Optional short mission title when action is offer_mission.',
            },
            missionReward: {
              type: Type.INTEGER,
              description: 'Optional cash reward between 400 and 1200 when action is offer_mission.',
            },
          },
          required: ['reply', 'action'],
        },
      },
    });

    const raw = (response.text || '{}').trim();
    const parsed = JSON.parse(raw) as {
      reply?: string;
      action?: string;
      missionTitle?: string;
      missionReward?: number;
    };

    res.json({
      reply: parsed.reply || 'Signal clear. Keep moving through the neon blocks.',
      action:
        parsed.action === 'offer_mission' || parsed.action === 'clear_heat'
          ? parsed.action
          : 'none',
      missionTitle: parsed.missionTitle || 'Syndicate Drop',
      missionReward:
        typeof parsed.missionReward === 'number'
          ? Math.max(400, Math.min(1500, Math.round(parsed.missionReward)))
          : 650,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Undercover comms error.';
    res.status(500).json({ error: message });
  }
});

interface IncomingClipMetadata {
  id?: unknown;
  name?: unknown;
  duration?: unknown;
  width?: unknown;
  height?: unknown;
  keyframes?: unknown;
}

const VALID_TRANSITIONS = new Set([
  'lightLeak',
  'smoothBlur',
  'crossfade',
  'flash',
  'zoomIn',
  'slideLeft',
  'dipBlack',
  'hardCut',
]);
const VALID_GRADES = new Set([
  'wedding-gold',
  'natural',
  'cinematic',
  'warm',
  'vibrant',
  'noir',
  'cool',
]);
const VALID_EFFECTS = new Set([
  'none',
  'film-glow',
  'golden-bokeh',
  'rose-petals',
  'sparkle-mist',
]);
const VALID_MUSIC = new Set([
  'wedding-strings',
  'upbeat-pop',
  'lofi-chill',
  'cinematic-pulse',
  'energetic-beat',
]);
const VALID_POSITIONS = new Set(['top', 'center', 'bottom']);
const VALID_SPEED_PROFILES = new Set([
  'constant',
  'slow-mo-drop',
  'ramp-in',
  'beat-pulse',
]);

function extractCleanErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Auto-edit failed.');
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
      if (parsed.error?.message) return parsed.error.message;
      if (parsed.message) return parsed.message;
    } catch {
      // fall through
    }
  }
  return raw;
}

function isTransientDemandError(err: unknown): boolean {
  const msg = extractCleanErrorMessage(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('overloaded')
  );
}

app.post('/api/video/auto-edit', async (req: Request, res: Response) => {
  try {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'Gemini API key is not configured in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body || {}) as {
      clips?: unknown;
      style?: unknown;
      aspectRatio?: unknown;
      instruction?: unknown;
      language?: unknown;
    };

    if (!Array.isArray(body.clips) || body.clips.length === 0) {
      res.status(400).json({ error: 'Please add at least 1 video clip to auto-edit.' });
      return;
    }

    const rawClips = (body.clips as IncomingClipMetadata[]).slice(0, 20);
    const clips = rawClips.map((c, idx) => {
      const id = typeof c.id === 'string' && c.id ? c.id : `clip-${idx + 1}`;
      const name = typeof c.name === 'string' ? c.name.slice(0, 120) : `Clip ${idx + 1}`;
      const duration =
        typeof c.duration === 'number' && Number.isFinite(c.duration) && c.duration > 0.2
          ? Math.min(300, c.duration)
          : 4;
      const width = typeof c.width === 'number' && c.width > 0 ? Math.round(c.width) : 1280;
      const height = typeof c.height === 'number' && c.height > 0 ? Math.round(c.height) : 720;
      const keyframes = Array.isArray(c.keyframes)
        ? c.keyframes
            .filter((k): k is string => typeof k === 'string' && k.startsWith('data:image/'))
            .slice(0, 3)
        : [];
      return { id, name, duration, width, height, keyframes };
    });

    const style = typeof body.style === 'string' ? body.style : 'wedding-cinema';
    const aspectRatio = typeof body.aspectRatio === 'string' ? body.aspectRatio : '16:9';
    const instruction =
      typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 500) : '';
    const language =
      body.language === 'hi' ? 'hi' : body.language === 'ur' ? 'ur' : 'en';

    const langLabel =
      language === 'hi'
        ? 'Hindi (Devanagari script, natural warm wording)'
        : language === 'ur'
          ? 'Roman Urdu (natural conversational Urdu in Latin script)'
          : 'English';

    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [];

    const clipSummaryText = clips
      .map(
        (c, i) =>
          `Clip ${i + 1}: id="${c.id}", filename="${c.name}", duration=${c.duration.toFixed(2)}s, resolution=${c.width}x${c.height}`
      )
      .join('\n');

    parts.push({
      text: `You are an elite luxury wedding & cinematic montage director.
The user uploaded ${clips.length} small video clips (potentially including wedding events such as Mehndi, Baraat, Nikah, Rukhsati, Walima, or general highlights) and wants you to combine and edit them together into one ultra-smooth, realistic, breathtaking film.

Target Editing Style: ${style}
Target Aspect Ratio: ${aspectRatio}
User Language Preference: ${langLabel}
User Custom Instruction: ${instruction || 'Make a truly professional wedding/montage film: vary pacing with slow-motion in emotional/hero moments and upbeat energy in celebration clips, plus realistic lighting effects and silky transitions.'}

Here are the uploaded clips:
${clipSummaryText}

Keyframes from each clip are attached in order below. Inspect the visual content, lighting, colors, outfits, and mood of every clip!
Create an editing plan that:
1. Includes ALL ${clips.length} clips. If these are wedding clips (e.g. Mehndi -> Baraat -> Nikah -> Rukhsati -> Walima), order them in a natural ceremonial story flow from anticipation and Baraat arrival to ceremony and Walima reception!
2. Trims dead air cleanly while preserving smooth, unhurried emotional beats (keep trimEnd - trimStart >= 1.2s unless source < 1.3s, and never exceed source duration).
3. Chooses silky smooth transitions ("lightLeak", "smoothBlur", "crossfade", "dipBlack", "zoomIn", "slideLeft", "flash", "hardCut") with generous smooth transitionDuration (0.45 to 0.75s for wedding/cinematic, 0.25 to 0.45s for reels). Avoid harsh jarring cuts for wedding-cinema! First clip should use "dipBlack" or "hardCut".
4. Varies pacing realistically across clips! Do NOT give every clip the same flat speed:
   - Choose "speed" (0.6 to 0.85 for dreamy slow-motion moments, 1.0 for natural motion, 1.15 to 1.35 for upbeat celebratory moments).
   - Choose "speedProfile":
     * "slow-mo-drop" (starts lively and drops smoothly into dramatic slow-motion — ideal for Baraat entry, couple smiles, or bouquet/petal throws)
     * "ramp-in" (starts in dreamy slow-mo and glides up to normal pace into the next cut)
     * "beat-pulse" (subtle rhythmic pace modulation for dance/celebration clips)
     * "constant" (steady speed for calm establishing shots or steady slow-mo)
5. Chooses a flattering, realistic colorGrade ("wedding-gold", "cinematic", "warm", "natural", "vibrant", "cool", "noir"). For wedding-cinema, prefer "wedding-gold", "warm", or "cinematic".
6. Places realistic visualEffect purposefully ("film-glow", "golden-bokeh", "rose-petals", "sparkle-mist", "none"):
   - "rose-petals" on romantic/Baraat/Rukhsati moments
   - "golden-bokeh" on warm evening/lantern shots
   - "sparkle-mist" on Walima reception/chandelier shots
   - "film-glow" for soft cinema halation
   - "none" on select clips so the film breathes naturally.
7. Writes short, poetic or punchy on-screen captions (2 to 5 words max, empty string "" on some clips so the visuals breathe) in ${langLabel}.
8. Recommends background music mood ("wedding-strings", "upbeat-pop", "lofi-chill", "cinematic-pulse", or "energetic-beat"). Use "wedding-strings" for wedding-cinema.
9. Writes a warm 1-2 sentence summary explaining your editing choices in ${langLabel}.`,
    });

    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      parts.push({ text: `--- Frames for clip id="${clip.id}" (${clip.name}) ---` });
      for (const kf of clip.keyframes) {
        const commaIdx = kf.indexOf(',');
        if (commaIdx > 0) {
          const header = kf.slice(0, commaIdx);
          const base64 = kf.slice(commaIdx + 1);
          const mimeMatch = header.match(/^data:([^;]+);/);
          parts.push({
            inlineData: {
              mimeType: mimeMatch ? mimeMatch[1] : 'image/jpeg',
              data: base64,
            },
          });
        }
      }
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        projectTitle: {
          type: Type.STRING,
          description: 'Beautiful short title for the final edited film.',
        },
        summary: {
          type: Type.STRING,
          description: '1-2 sentence explanation of how the clips were arranged and styled.',
        },
        recommendedMusic: {
          type: Type.STRING,
          description:
            'One of: wedding-strings, upbeat-pop, lofi-chill, cinematic-pulse, energetic-beat',
        },
        segments: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              sourceClipId: { type: Type.STRING },
              trimStart: { type: Type.NUMBER },
              trimEnd: { type: Type.NUMBER },
              speed: { type: Type.NUMBER },
              speedProfile: { type: Type.STRING },
              transitionIn: { type: Type.STRING },
              transitionDuration: { type: Type.NUMBER },
              colorGrade: { type: Type.STRING },
              visualEffect: { type: Type.STRING },
              caption: { type: Type.STRING },
              captionPosition: { type: Type.STRING },
              directorNote: { type: Type.STRING },
            },
            required: [
              'sourceClipId',
              'trimStart',
              'trimEnd',
              'speed',
              'speedProfile',
              'transitionIn',
              'transitionDuration',
              'colorGrade',
              'visualEffect',
              'caption',
              'captionPosition',
              'directorNote',
            ],
          },
        },
      },
      required: ['projectTitle', 'summary', 'recommendedMusic', 'segments'],
    };

    const callModel = async (modelName: string) =>
      ai.models.generateContent({
        model: modelName,
        contents: { parts },
        config: {
          ...(modelName === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema,
        },
      });

    let response;
    let lastErr: unknown;
    const attempts = [
      { model: 'gemini-4-hydrogen', delayMs: 0 },
      { model: 'gemini-4-hydrogen', delayMs: 700 },
      { model: 'gemini-3.5-flash-lite', delayMs: 300 },
    ];
    for (const attempt of attempts) {
      if (attempt.delayMs > 0) {
        await new Promise((r) => setTimeout(r, attempt.delayMs));
      }
      try {
        response = await callModel(attempt.model);
        break;
      } catch (err) {
        lastErr = err;
        if (!isTransientDemandError(err)) {
          throw err;
        }
      }
    }
    if (!response) {
      throw lastErr || new Error('AI Director is temporarily busy. Please try again.');
    }

    const rawText = (response.text || '{}').trim();
    const parsed = JSON.parse(rawText) as {
      projectTitle?: string;
      summary?: string;
      recommendedMusic?: string;
      segments?: Array<{
        sourceClipId?: string;
        trimStart?: number;
        trimEnd?: number;
        speed?: number;
        speedProfile?: string;
        transitionIn?: string;
        transitionDuration?: number;
        colorGrade?: string;
        visualEffect?: string;
        caption?: string;
        captionPosition?: string;
        directorNote?: string;
      }>;
    };

    const clipMap = new Map(clips.map((c) => [c.id, c]));
    const usedIds = new Set<string>();
    const sanitizedSegments = [];

    const incomingSegments = Array.isArray(parsed.segments) ? parsed.segments : [];
    for (let i = 0; i < incomingSegments.length; i++) {
      const seg = incomingSegments[i];
      const clip = seg.sourceClipId ? clipMap.get(seg.sourceClipId) : undefined;
      if (!clip) continue;
      usedIds.add(clip.id);

      const minSpan = Math.min(0.8, clip.duration * 0.6);
      const rawStart =
        typeof seg.trimStart === 'number' && Number.isFinite(seg.trimStart)
          ? seg.trimStart
          : 0;
      const trimStart = Math.max(0, Math.min(clip.duration - minSpan, rawStart));
      const rawEnd =
        typeof seg.trimEnd === 'number' && Number.isFinite(seg.trimEnd)
          ? seg.trimEnd
          : clip.duration;
      const trimEnd = Math.max(trimStart + minSpan, Math.min(clip.duration, rawEnd));

      const rawSpeed =
        typeof seg.speed === 'number' && Number.isFinite(seg.speed) ? seg.speed : 1;
      const speed = Math.max(0.55, Math.min(2.0, Math.round(rawSpeed * 20) / 20));

      const speedProfile =
        seg.speedProfile && VALID_SPEED_PROFILES.has(seg.speedProfile)
          ? seg.speedProfile
          : style === 'wedding-cinema'
            ? i % 2 === 0
              ? 'slow-mo-drop'
              : 'ramp-in'
            : 'constant';

      const transitionIn =
        seg.transitionIn && VALID_TRANSITIONS.has(seg.transitionIn)
          ? seg.transitionIn
          : i === 0
            ? 'dipBlack'
            : 'lightLeak';

      const rawTransDur =
        typeof seg.transitionDuration === 'number' && Number.isFinite(seg.transitionDuration)
          ? seg.transitionDuration
          : 0.5;
      const transitionDuration =
        transitionIn === 'hardCut' ? 0 : Math.max(0.25, Math.min(0.85, rawTransDur));

      const colorGrade =
        seg.colorGrade && VALID_GRADES.has(seg.colorGrade)
          ? seg.colorGrade
          : 'wedding-gold';

      const visualEffect =
        seg.visualEffect && VALID_EFFECTS.has(seg.visualEffect)
          ? seg.visualEffect
          : style === 'wedding-cinema'
            ? 'film-glow'
            : 'none';

      const captionPosition =
        seg.captionPosition && VALID_POSITIONS.has(seg.captionPosition)
          ? seg.captionPosition
          : 'bottom';

      sanitizedSegments.push({
        id: `seg-${i + 1}-${clip.id}`,
        sourceClipId: clip.id,
        trimStart: Number(trimStart.toFixed(2)),
        trimEnd: Number(trimEnd.toFixed(2)),
        speed,
        speedProfile,
        transitionIn,
        transitionDuration: Number(transitionDuration.toFixed(2)),
        colorGrade,
        visualEffect,
        caption: typeof seg.caption === 'string' ? seg.caption.slice(0, 60) : '',
        captionPosition,
        volume: 0.85,
        directorNote:
          typeof seg.directorNote === 'string' ? seg.directorNote.slice(0, 140) : '',
      });
    }

    // Ensure every uploaded clip appears at least once if Gemini omitted any
    for (const clip of clips) {
      if (!usedIds.has(clip.id)) {
        sanitizedSegments.push({
          id: `seg-extra-${clip.id}`,
          sourceClipId: clip.id,
          trimStart: 0,
          trimEnd: Number(clip.duration.toFixed(2)),
          speed: 1,
          speedProfile: style === 'wedding-cinema' ? 'slow-mo-drop' : 'constant',
          transitionIn: sanitizedSegments.length === 0 ? 'dipBlack' : 'smoothBlur',
          transitionDuration: sanitizedSegments.length === 0 ? 0.35 : 0.55,
          colorGrade: style === 'wedding-cinema' ? 'wedding-gold' : 'cinematic',
          visualEffect: style === 'wedding-cinema' ? 'film-glow' : 'none',
          caption: '',
          captionPosition: 'bottom',
          volume: 0.85,
          directorNote: 'Included in sequence for complete coverage.',
        });
      }
    }

    const recommendedMusic =
      parsed.recommendedMusic && VALID_MUSIC.has(parsed.recommendedMusic)
        ? parsed.recommendedMusic
        : style === 'wedding-cinema'
          ? 'wedding-strings'
          : 'upbeat-pop';

    res.json({
      projectTitle:
        typeof parsed.projectTitle === 'string' && parsed.projectTitle.trim()
          ? parsed.projectTitle.trim().slice(0, 80)
          : 'Wedding & Montage Film',
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 320)
          : 'All clips combined with dynamic slow-motion ramps, smooth transitions, and unified color grading.',
      recommendedMusic,
      segments: sanitizedSegments,
    });
  } catch (err) {
    const cleanMsg = extractCleanErrorMessage(err);
    const status = isTransientDemandError(err) ? 503 : 500;
    res.status(status).json({ error: cleanMsg });
  }
});

const VALID_TTS_VOICES = new Set(['Charon', 'Kore', 'Fenrir', 'Zephyr', 'Puck']);
const VOICE_TO_GTX_LANG: Record<string, string> = {
  Charon: 'en-GB',
  Fenrir: 'en-GB',
  Kore: 'en-US',
  Zephyr: 'en-US',
  Puck: 'en-AU',
};
const ttsAudioCache = new Map<string, { buffer: Buffer; mimeType: string }>();
const TTS_CACHE_MAX_ENTRIES = 350;
let ttsAiSingleton: GoogleGenAI | null = null;
let geminiTtsCooldownUntil = 0;

function getTtsAiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!ttsAiSingleton) {
    ttsAiSingleton = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        timeout: 7000,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return ttsAiSingleton;
}

function splitTextForNaturalTts(text: string, maxLen = 170): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const words = clean.split(' ');
  const segments: string[] = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length > maxLen && current) {
      segments.push(current.trim());
      current = w;
    } else {
      current = current ? `${current} ${w}` : w;
    }
  }
  if (current) segments.push(current.trim());
  return segments;
}

async function fetchNaturalFallbackMpeg(text: string, voiceName: string): Promise<Buffer> {
  const tl = VOICE_TO_GTX_LANG[voiceName] || 'en-GB';
  const segments = splitTextForNaturalTts(text, 170);
  const buffers: Buffer[] = [];

  for (const seg of segments) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(seg)}&tl=${encodeURIComponent(tl)}&client=tw-ob`;
    const upstream = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://translate.google.com/',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!upstream.ok) {
      throw new Error(`Fallback TTS HTTP ${upstream.status}`);
    }
    buffers.push(Buffer.from(await upstream.arrayBuffer()));
  }

  return Buffer.concat(buffers);
}

app.post('/api/tts', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      text?: unknown;
      voiceName?: unknown;
      rate?: unknown;
    };

    const rawText = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'Text is required for speech generation.' });
      return;
    }

    const clippedText = rawText.slice(0, 1200);
    const voiceName =
      typeof body.voiceName === 'string' && VALID_TTS_VOICES.has(body.voiceName)
        ? body.voiceName
        : 'Charon';
    const rate = body.rate === 0.75 ? 0.75 : 1;

    const cacheKey = `${voiceName}|${rate}|${clippedText}`;
    const cachedAudio = ttsAudioCache.get(cacheKey);
    if (cachedAudio) {
      ttsAudioCache.delete(cacheKey);
      ttsAudioCache.set(cacheKey, cachedAudio);
      res.setHeader('Content-Type', cachedAudio.mimeType);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader('Content-Length', String(cachedAudio.buffer.length));
      res.send(cachedAudio.buffer);
      return;
    }

    let finalBuffer: Buffer | null = null;
    let finalMime = 'audio/mpeg';

    const ttsAi = getTtsAiClient();
    const canTryGeminiTts = Boolean(ttsAi) && Date.now() >= geminiTtsCooldownUntil;

    if (canTryGeminiTts && ttsAi) {
      try {
        const stylePrompt =
          rate === 0.75
            ? 'Speak slowly, warmly, and clearly like a real human English teacher articulating every word naturally for a student.'
            : 'Speak naturally, warmly, and clearly like a real human English speaker and teacher in a quiet room.';

        const response = await ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: clippedText,
                  speechMetadata: { style: stylePrompt },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });

        const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (base64Audio) {
          finalBuffer = Buffer.from(base64Audio, 'base64');
          finalMime = 'audio/wav';
        }
      } catch (err) {
        const msg = extractCleanErrorMessage(err).toLowerCase();
        if (
          msg.includes('429') ||
          msg.includes('quota') ||
          msg.includes('resource_exhausted') ||
          msg.includes('limit') ||
          isTransientDemandError(err)
        ) {
          // Pause Gemini TTS calls for 15 minutes and transparently serve unlimited natural MP3 speech
          geminiTtsCooldownUntil = Date.now() + 15 * 60 * 1000;
        }
      }
    }

    if (!finalBuffer) {
      finalBuffer = await fetchNaturalFallbackMpeg(clippedText, voiceName);
      finalMime = 'audio/mpeg';
    }

    ttsAudioCache.set(cacheKey, { buffer: finalBuffer, mimeType: finalMime });
    if (ttsAudioCache.size > TTS_CACHE_MAX_ENTRIES) {
      const oldestKey = ttsAudioCache.keys().next().value;
      if (oldestKey) ttsAudioCache.delete(oldestKey);
    }

    res.setHeader('Content-Type', finalMime);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Content-Length', String(finalBuffer.length));
    res.send(finalBuffer);
  } catch {
    res.status(503).json({ error: 'Voice service temporarily unavailable offline.' });
  }
});

const tutorResponseCache = new Map<string, Record<string, unknown>>();
let geminiTutorCooldownUntil = 0;

function buildLocalRomanTutorFallback(rawQuery: string): Record<string, unknown> | null {
  const q = rawQuery.toLowerCase();
  if (q.includes('doctor') || q.includes('gale') || q.includes('pait') || q.includes('dard')) {
    return {
      simpleEnglish: 'Doctor, I have a pain in my throat and stomach.',
      simpleRoman: 'Doctor sahab, mere gale aur pait mein dard hai.',
      spokenGuide: 'Dawk-tur, ai hav a payn in mai throht and stum-ik.',
      politeEnglish: 'Excuse me doctor, could you please check my throat and stomach? I am in pain.',
      politeRoman: 'Maaf kijiye doctor sahab, kya aap mera gala aur pait check kar sakte hain? Mujhe dard hai.',
      casualEnglish: 'I have a bad sore throat and a stomachache today.',
      casualRoman: 'Aaj mera gala kharab hai aur pait mein bhi dard hai.',
      howBuiltRoman: '"I have a pain in..." dard batane ka sab se aasaan aur sahih formula hai.',
      silentTipRoman: 'Stomach mein "ch" ki aawaz "K" jaisi hoti hai (stum-ik), aur throat mein "oa" lamba "oh" bolte hain.',
      wordMeanings: [
        { word: 'Throat', meaning: 'Gala (halq)' },
        { word: 'Stomach', meaning: 'Pait (maida)' },
        { word: 'Pain', meaning: 'Dard / takleef' },
        { word: 'Check', meaning: 'Muaina karna' },
      ],
    };
  }
  if (q.includes('chhutti') || q.includes('chutti') || q.includes('leave') || q.includes('boss')) {
    return {
      simpleEnglish: 'I need one day of leave tomorrow.',
      simpleRoman: 'Mujhe kal ek din ki chhutti chahiye.',
      spokenGuide: 'Ai need wun day ov leev tu-mor-oh.',
      politeEnglish: 'Excuse me sir, may I please take a day off tomorrow due to an urgent work at home?',
      politeRoman: 'Maaf kijiye sir, kya main kal ghar ke zaroori kaam ki wajah se ek din ki chhutti le sakta hoon?',
      casualEnglish: 'Hey, I cannot come in tomorrow because I need a day off.',
      casualRoman: 'Suno, main kal nahi aa sakunga kyunki mujhe ek chhutti chahiye.',
      howBuiltRoman: 'Izzat se ijazat maangne ke liye hamesha "May I please..." ya "Could I..." se shuru karein.',
      silentTipRoman: 'Tomorrow ke aakhir mein "w" bilkul halka aur naram hota hai.',
      wordMeanings: [
        { word: 'Leave', meaning: 'Chhutti' },
        { word: 'Tomorrow', meaning: 'Aane wala kal' },
        { word: 'Urgent', meaning: 'Zaroori / fori' },
        { word: 'Permission', meaning: 'Ijazat' },
      ],
    };
  }
  if (q.includes('rate') || q.includes('qeemat') || q.includes('kam') || q.includes('dukandar')) {
    return {
      simpleEnglish: 'Please lower the price a little bit.',
      simpleRoman: 'Meharbani karke qeemat thodi kam kar dein.',
      spokenGuide: 'Pleez loh-er the prais a lit-l bit.',
      politeEnglish: 'Excuse me, could you please give me a small discount on this?',
      politeRoman: 'Maaf kijiye, kya aap is par thoda discount de sakte hain?',
      casualEnglish: 'Come on brother, make the price a bit cheaper for me.',
      casualRoman: 'Chalo bhai, mere liye thoda munasib rate laga dein.',
      howBuiltRoman: 'Dukaan par "Give me a discount" ya "Lower the price" bolna sab se natural lagta hai.',
      silentTipRoman: 'Price mein aakhri "e" silent hota hai; aur "could" mein "L" silent hai (kud).',
      wordMeanings: [
        { word: 'Price', meaning: 'Qeemat / daam' },
        { word: 'Discount', meaning: 'Riyayat / kami' },
        { word: 'Cheaper', meaning: 'Sasta' },
        { word: 'Please', meaning: 'Meharbani karke' },
      ],
    };
  }
  if (q.includes('rasta') || q.includes('way') || q.includes('poochh') || q.includes('puch')) {
    return {
      simpleEnglish: 'Excuse me, can you tell me the way to this place?',
      simpleRoman: 'Maaf kijiye, kya aap mujhe yahan ka rasta bata sakte hain?',
      spokenGuide: 'Ik-skyooz mee, kan yoo tel mee the way tu this plays?',
      politeEnglish: 'Excuse me, could you please guide me on how to reach the nearest station?',
      politeRoman: 'Maaf kijiye, kya aap mujhe qareebi station pahunchne ka rasta samjha sakte hain?',
      casualEnglish: 'Hey friend, do you know which way the market is?',
      casualRoman: 'Suno dost, kya aapko pata hai bazaar kis taraf hai?',
      howBuiltRoman: 'Ajnabi se baat shuru karne ke liye pehle "Excuse me" zaroor bolein.',
      silentTipRoman: 'Know mein shuru ka "k" silent hai (noh), aur could mein "l" silent hai (kud).',
      wordMeanings: [
        { word: 'Excuse me', meaning: 'Maaf kijiye / suniye' },
        { word: 'Way', meaning: 'Rasta' },
        { word: 'Nearest', meaning: 'Sab se qareeb' },
        { word: 'Guide', meaning: 'Rehnumai / rasta batana' },
      ],
    };
  }
  return null;
}

app.post('/api/tutor', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as { query?: unknown };
    const rawQuery = typeof body.query === 'string' ? body.query.trim().slice(0, 400) : '';
    if (!rawQuery) {
      res.status(400).json({ error: 'Apna sawal ya jumla likhein.' });
      return;
    }

    const cacheKey = rawQuery.toLowerCase();
    const cached = tutorResponseCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (apiKey && Date.now() >= geminiTutorCooldownUntil) {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: 7000,
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const tutorSchema = {
        type: Type.OBJECT,
        properties: {
          simpleEnglish: { type: Type.STRING },
          simpleRoman: { type: Type.STRING },
          spokenGuide: { type: Type.STRING },
          politeEnglish: { type: Type.STRING },
          politeRoman: { type: Type.STRING },
          casualEnglish: { type: Type.STRING },
          casualRoman: { type: Type.STRING },
          howBuiltRoman: { type: Type.STRING },
          silentTipRoman: { type: Type.STRING },
          wordMeanings: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                word: { type: Type.STRING },
                meaning: { type: Type.STRING },
              },
              required: ['word', 'meaning'],
            },
          },
        },
        required: [
          'simpleEnglish',
          'simpleRoman',
          'spokenGuide',
          'politeEnglish',
          'politeRoman',
          'casualEnglish',
          'casualRoman',
          'howBuiltRoman',
          'silentTipRoman',
          'wordMeanings',
        ],
      };

      const modelsToTry = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
      for (const modelName of modelsToTry) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: `User wants to say this in English: "${rawQuery}"`,
            config: {
              abortSignal: AbortSignal.timeout(6500),
              systemInstruction:
                'You are a warm, crystal-clear personal English teacher for Urdu/Hindi speakers learning spoken English in Roman Urdu. Given any Roman Urdu, Hindi, Urdu, or broken English thought, give 3 ready natural English ways to say it (Simple, Polite, Casual Friend), exact pronunciation tips in easy Roman letters, how the sentence was built in simple Roman Urdu, any silent letter tips, and key word meanings.',
              ...(modelName === 'gemini-4-hydrogen'
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
              responseMimeType: 'application/json',
              responseSchema: tutorSchema,
            },
          });

          const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
          if (typeof parsed.simpleEnglish === 'string' && parsed.simpleEnglish.trim()) {
            tutorResponseCache.set(cacheKey, parsed);
            if (tutorResponseCache.size > 200) {
              const oldest = tutorResponseCache.keys().next().value;
              if (oldest) tutorResponseCache.delete(oldest);
            }
            res.json(parsed);
            return;
          }
        } catch (err) {
          if (isTransientDemandError(err)) {
            geminiTutorCooldownUntil = Date.now() + 3 * 60 * 1000;
          }
        }
      }
    }

    const builtInMatch = buildLocalRomanTutorFallback(rawQuery);
    if (builtInMatch) {
      res.json(builtInMatch);
      return;
    }

    // Secondary free translation fallback via MyMemory API (handles Roman Urdu via hi|en cleanly)
    let translated = '';
    try {
      const hasNonAscii = /[^\x00-\x7F]/.test(rawQuery);
      const langPair = hasNonAscii ? 'Autodetect|en' : 'hi|en';
      const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(rawQuery)}&langpair=${encodeURIComponent(langPair)}`;
      const mmRes = await fetch(mmUrl, { signal: AbortSignal.timeout(5500) });
      if (mmRes.ok) {
        const mmData = (await mmRes.json()) as {
          responseData?: { translatedText?: string };
        };
        if (mmData.responseData?.translatedText) {
          translated = mmData.responseData.translatedText.trim();
        }
      }
    } catch {
      // ignore
    }

    const cleanEnglish = translated || rawQuery;
    const loweredStart =
      cleanEnglish.length > 1
        ? `${cleanEnglish.charAt(0).toLowerCase()}${cleanEnglish.slice(1)}`
        : cleanEnglish;

    const fallbackPayload = {
      simpleEnglish: cleanEnglish,
      simpleRoman: rawQuery,
      spokenGuide: 'Upar "Sunain & Bolein" dabaa kar asli lehja sunein aur saath dohrayein',
      politeEnglish: `Excuse me, ${loweredStart}`,
      politeRoman: `Adab se: ${rawQuery}`,
      casualEnglish: `Hey, ${loweredStart}`,
      casualRoman: `Dost ke saath: ${rawQuery}`,
      howBuiltRoman:
        'Yeh seedha aur sahih English jumla hai. Har lafz par tap karke uska matlab aur silent letter bhi dekh sakte hain.',
      silentTipRoman: 'Laal rang mein dikhne wale silent letters bolte waqt chup rakhein.',
      wordMeanings: [],
    };
    if (translated) {
      tutorResponseCache.set(cacheKey, fallbackPayload);
    }
    res.json(fallbackPayload);
  } catch {
    res.status(503).json({ error: 'Translation abhi unavailable hai — dobara koshish karein.' });
  }
});

// SpeakUp Live Voice/Text Roleplay Simulator (Shop, Interview, Airport, Doctor, Client Call)
app.post('/api/ai/roleplay', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      scenario?: unknown;
      userMessage?: unknown;
      history?: unknown;
    };
    const scenario = typeof body.scenario === 'string' ? body.scenario.trim().slice(0, 80) : 'shop';
    const userMessage = typeof body.userMessage === 'string' ? body.userMessage.trim().slice(0, 400) : '';
    const history = Array.isArray(body.history) ? body.history.slice(-8) : [];

    if (!userMessage) {
      res.status(400).json({ error: 'Apna jawab likhein ya bolein.' });
      return;
    }

    const scenarioDescriptions: Record<string, string> = {
      shop: 'You are a friendly English-speaking shopkeeper in a grocery & electronics store. Help the customer politely and ask natural follow-up questions.',
      interview: 'You are a calm, encouraging hiring manager conducting a practical job interview. Ask one simple clear question at a time.',
      airport: 'You are a helpful airport check-in & immigration officer. Guide the traveler politely.',
      doctor: 'You are a warm, attentive clinic doctor asking the patient about their symptoms clearly.',
      client: 'You are an international freelance/business client discussing work timeline and budget politely.',
    };

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (apiKey && Date.now() >= geminiTutorCooldownUntil) {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: 8000,
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });

      const historyText = history
        .map((m: unknown) => {
          const item = m as { role?: unknown; text?: unknown };
          return `${item.role === 'user' ? 'Learner' : 'Partner'}: ${String(item.text || '').slice(0, 200)}`;
        })
        .join('\n');

      const roleplaySchema = {
        type: Type.OBJECT,
        properties: {
          aiReply: { type: Type.STRING, description: 'Natural short English reply in character (1-2 sentences).' },
          aiReplyRoman: { type: Type.STRING, description: 'Roman Urdu meaning of aiReply.' },
          feedbackRoman: { type: Type.STRING, description: 'Kind, encouraging feedback on learner sentence in Roman Urdu (1 sentence).' },
          tipBetterEnglish: { type: Type.STRING, description: 'Natural corrected/polished version of what learner tried to say.' },
          suggestedReplies: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                english: { type: Type.STRING },
                roman: { type: Type.STRING },
              },
              required: ['english', 'roman'],
            },
          },
        },
        required: ['aiReply', 'aiReplyRoman', 'feedbackRoman', 'tipBetterEnglish', 'suggestedReplies'],
      };

      for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: `${historyText ? `${historyText}\n` : ''}Learner just said: "${userMessage}"`,
            config: {
              abortSignal: AbortSignal.timeout(7500),
              systemInstruction: `${scenarioDescriptions[scenario] || scenarioDescriptions.shop}
The learner is an Urdu/Hindi speaker practicing natural spoken English (might write broken English or Roman Urdu). Always stay warm, reply in 1-2 short natural English sentences, give accurate Roman Urdu translation, friendly 1-line feedback on their line, a polished natural version of their line, and 2 short suggested next replies they can tap/speak.`,
              ...(modelName === 'gemini-4-hydrogen' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
              responseMimeType: 'application/json',
              responseSchema: roleplaySchema,
            },
          });

          const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
          if (typeof parsed.aiReply === 'string' && parsed.aiReply.trim()) {
            res.json(parsed);
            return;
          }
        } catch (err) {
          if (isTransientDemandError(err)) {
            geminiTutorCooldownUntil = Date.now() + 2 * 60 * 1000;
          }
        }
      }
    }

    // Smart scenario fallback so Roleplay Simulator always responds meaningfully even offline
    const fallbackByScenario: Record<string, Record<string, unknown>> = {
      shop: {
        aiReply: 'Of course! This one is fresh and costs 500 rupees. Would you like a bag with that?',
        aiReplyRoman: 'Bilkul! Yeh bilkul taaza hai aur 500 rupay ka hai. Kya aapko iske saath theli chahiye?',
        feedbackRoman: 'Aapka jumla bilkul samajh aa gaya! Dukaan par "Could I see..." ya "How much is this?" bahut natural lagta hai.',
        tipBetterEnglish: 'Excuse me, how much is this item?',
        suggestedReplies: [
          { english: 'Yes please, give me two.', roman: 'Ji haan, mujhe do de dein.' },
          { english: 'Can you lower the price a bit?', roman: 'Kya aap qeemat thodi kam kar sakte hain?' },
        ],
      },
      interview: {
        aiReply: 'Thank you for sharing that. Tell me about your biggest strength at work.',
        aiReplyRoman: 'Batane ka shukriya. Mujhe apne kaam ki sabse badi khoobi ke baare mein batayein.',
        feedbackRoman: 'Shabash! Interview mein aaram se aur confident ho kar chhote jumle bolein.',
        tipBetterEnglish: 'I am a fast learner and very punctual.',
        suggestedReplies: [
          { english: 'I always finish my work on time.', roman: 'Main apna kaam hamesha waqt par mukammal karta hoon.' },
          { english: 'I work very well with a team.', roman: 'Main team ke saath mil kar achha kaam karta hoon.' },
        ],
      },
      airport: {
        aiReply: 'Sure, please show me your passport and boarding pass. Window or aisle seat?',
        aiReplyRoman: 'Zaroor, apna passport aur boarding pass dikhayein. Khidki wali seat chahiye ya raaste wali?',
        feedbackRoman: 'Bahut achha! Airport par "Here is my passport" bolna bilkul sahih rehta hai.',
        tipBetterEnglish: 'I would like a window seat, please.',
        suggestedReplies: [
          { english: 'A window seat, please.', roman: 'Meharbani karke khidki wali seat dein.' },
          { english: 'Which gate is my flight at?', roman: 'Meri flight kis gate par hai?' },
        ],
      },
      doctor: {
        aiReply: 'I understand. How many days have you been feeling like this, and do you have a fever?',
        aiReplyRoman: 'Main samajh gaya. Aapko yeh takleef kitne din se hai, aur kya bukhar bhi hai?',
        feedbackRoman: 'Bilkul theek kaha! Doctor ko "Since yesterday" (kal se) ya "For two days" batana aasaan hota hai.',
        tipBetterEnglish: 'I have had this pain since yesterday.',
        suggestedReplies: [
          { english: 'For two days, and mild fever.', roman: 'Do din se, aur halka bukhar hai.' },
          { english: 'Should I take this medicine after meals?', roman: 'Kya main yeh dawa khane ke baad loon?' },
        ],
      },
      client: {
        aiReply: 'Sounds reasonable! When can you deliver the first draft, and what is your rate?',
        aiReplyRoman: 'Baat munasib lagti hai! Aap pehla kaam kab de sakte hain, aur aapka rate kya hai?',
        feedbackRoman: 'Bohat umda! Client se baat karte waqt "I can deliver by Friday" bolna professional lagta hai.',
        tipBetterEnglish: 'I can complete this project within three days.',
        suggestedReplies: [
          { english: 'I can send the first draft tomorrow.', roman: 'Main pehla draft kal bhej sakta hoon.' },
          { english: 'My rate for this project is $50.', roman: 'Is kaam ka mera rate 50 dollar hai.' },
        ],
      },
    };
    res.json(fallbackByScenario[scenario] || fallbackByScenario.shop);
  } catch {
    res.status(503).json({ error: 'Roleplay abhi connect nahi ho saka — dobara koshish karein.' });
  }
});

// Transcribe spoken voice clips (Android WebView / MediaRecorder fallback via gemini-3.5-transcribe)
app.post('/api/ai/transcribe', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as { audioBase64?: unknown; mimeType?: unknown };
    const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const mimeType = typeof body.mimeType === 'string' && body.mimeType.startsWith('audio/')
      ? body.mimeType.split(';')[0].trim()
      : 'audio/webm';

    const base64Data = rawAudio.includes('base64,') ? rawAudio.split('base64,')[1] : rawAudio;
    if (!base64Data || base64Data.length < 100) {
      res.status(400).json({ error: 'Aawaz record nahi hui — mic ke qareeb bolein.' });
      return;
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({ error: 'AI key configured nahi hai — Settings > Secrets check karein.' });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 12000,
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Data,
            },
          },
          {
            text: 'Transcribe the speaker audio accurately into English text (keep any mixed Roman Urdu words faithfully if spoken). Return only the spoken words.',
          },
        ],
      },
    });

    const transcript = (response.text || '').trim();
    if (!transcript) {
      res.status(422).json({ error: 'Aawaz saaf samajh nahi aayi — dubara bolein.' });
      return;
    }

    res.json({ transcript });
  } catch (err) {
    res.status(503).json({
      error: extractCleanErrorMessage(err) || 'Voice transcribe karne mein rukawat aayi.',
    });
  }
});

// Real-Life AI Best Friend Live Voice Call + Mistake Catcher & Corrector
app.post('/api/ai/friend-call', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      mood?: unknown;
      userMessage?: unknown;
      history?: unknown;
    };
    const mood = typeof body.mood === 'string' ? body.mood.trim().slice(0, 60) : 'best-friend';
    const userMessage = typeof body.userMessage === 'string' ? body.userMessage.trim().slice(0, 600) : '';
    const history = Array.isArray(body.history) ? body.history.slice(-10) : [];

    if (!userMessage) {
      res.status(400).json({ error: 'Pehle apni baat bolein ya likhein.' });
      return;
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({ error: 'AI Voice Friend ke liye GEMINI_API_KEY missing hai.' });
      return;
    }

    const moodPrompts: Record<string, string> = {
      'best-friend':
        'You are Zain, the learner’s close real-life best friend on a voice phone call. Chat warmly like real buddies: ask where they are right now, how they are doing today, what they are doing, whether they are going anywhere later, who they are hanging out with, what they ate, etc.',
      morning:
        'You are Zain, a cheerful real-life friend calling in the morning. Ask if they slept well, what their mood is, what they plan to do today, and chat casually.',
      hangout:
        'You are Zain, a fun real-life friend planning an outing or tea hangout. Ask if they are free today, where they want to go, what happened earlier today, and keep the energy lively.',
      'life-work':
        'You are Zain, a supportive real-life friend catching up about work, daily routine, family, and goals. Ask relatable everyday questions and encourage them.',
    };

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 12000,
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const historyText = history
      .map((m: unknown) => {
        const item = m as { role?: unknown; text?: unknown };
        return `${item.role === 'user' ? 'Friend (Learner)' : 'Zain (You)'}: ${String(item.text || '').slice(0, 220)}`;
      })
      .join('\n');

    const friendSchema = {
      type: Type.OBJECT,
      properties: {
        hasMistake: {
          type: Type.BOOLEAN,
          description: 'True if the learner made any grammar, tense, preposition, article, word-order, or mixed-Urdu mistake; false if natural and correct.',
        },
        fluencyScore: {
          type: Type.INTEGER,
          description: 'Integer fluency & accuracy score from 1 to 100.',
        },
        mistakeFoundRoman: {
          type: Type.STRING,
          description: 'Clear, friendly Roman Urdu explanation of the exact mistake and rule (or praise in Roman Urdu if hasMistake is false).',
        },
        sayThisInstead: {
          type: Type.STRING,
          description: 'The exact natural, spoken English sentence the learner should say instead (or the polished best-friend phrasing if already correct).',
        },
        sayThisInsteadSpoken: {
          type: Type.STRING,
          description: 'Easy phonetic guide in Roman letters showing how to pronounce sayThisInstead smoothly.',
        },
        spokenCoachTip: {
          type: Type.STRING,
          description: 'If hasMistake is true: a short, encouraging 1-sentence English coaching tip spoken aloud on the call, e.g. "Quick tip bro: instead of that, say: I am at home right now." Empty string if hasMistake is false.',
        },
        friendReplyEnglish: {
          type: Type.STRING,
          description: 'Zain’s warm, natural, real-life best friend response (1-2 short punchy spoken sentences) ALWAYS ending with a natural follow-up question like a real phone call.',
        },
        friendReplyRoman: {
          type: Type.STRING,
          description: 'Accurate, natural Roman Urdu translation of friendReplyEnglish.',
        },
        quickHints: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              english: { type: Type.STRING },
              roman: { type: Type.STRING },
            },
            required: ['english', 'roman'],
          },
          description: '2 short natural English replies the learner could say next.',
        },
      },
      required: [
        'hasMistake',
        'fluencyScore',
        'mistakeFoundRoman',
        'sayThisInstead',
        'sayThisInsteadSpoken',
        'spokenCoachTip',
        'friendReplyEnglish',
        'friendReplyRoman',
        'quickHints',
      ],
    };

    const systemInstruction = `${moodPrompts[mood] || moodPrompts['best-friend']}
IMPORTANT RULES:
1. Talk 100% like a real human friend on an actual phone call — casual, warm, curious, never robotic or textbook-stiff. Keep friendReplyEnglish natural and concise (1–2 short sentences) and ALWAYS end with a genuine friend question ("Where are you right now?", "Are you heading out anywhere today?", "What did you eat?", "How's everything at home?", etc.) so the call feels alive.
2. Carefully inspect the learner's latest line for ANY English mistake (wrong tense like "I go yesterday", missing "to/at/in/a/the", wrong verb "is/am/are", broken phrasing, or Urdu words). Even if you understand them, NEVER skip real mistakes — catch them kindly in mistakeFoundRoman (Roman Urdu) and give the exact clean natural sentence in sayThisInstead!
3. If their sentence was completely correct and natural, set hasMistake to false, praise them warmly in Roman Urdu, keep spokenCoachTip empty, and keep sayThisInstead as a super natural phrasing.`;

    let lastErr: unknown;
    for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: `${historyText ? `${historyText}\n` : ''}Friend (Learner) just spoke: "${userMessage}"`,
          config: {
            abortSignal: AbortSignal.timeout(11000),
            systemInstruction,
            ...(modelName === 'gemini-4-hydrogen'
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: friendSchema,
          },
        });

        const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
        if (typeof parsed.friendReplyEnglish === 'string' && parsed.friendReplyEnglish.trim()) {
          res.json(parsed);
          return;
        }
      } catch (err) {
        lastErr = err;
      }
    }

    res.status(503).json({
      error: extractCleanErrorMessage(lastErr) || 'AI dost abhi call par connect nahi ho saka — dubara try karein.',
    });
  } catch (err) {
    res.status(500).json({ error: extractCleanErrorMessage(err) });
  }
});

// SpeakUp Unified Smart Assistant: Reply Helper, Diary Grammar Checker, Two-Way Translator
app.post('/api/ai/assistant', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      mode?: unknown;
      input?: unknown;
      context?: unknown;
    };
    const mode = typeof body.mode === 'string' ? body.mode : 'two-way';
    const input = typeof body.input === 'string' ? body.input.trim().slice(0, 1200) : '';
    if (!input) {
      res.status(400).json({ error: 'Pehle kuch likhein ya bolein.' });
      return;
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (apiKey && Date.now() >= geminiTutorCooldownUntil) {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: 8000,
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });

      if (mode === 'reply-helper') {
        const schema = {
          type: Type.OBJECT,
          properties: {
            summaryRoman: { type: Type.STRING, description: 'Clear Roman Urdu meaning of what was pasted or asked.' },
            replies: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  tone: { type: Type.STRING },
                  english: { type: Type.STRING },
                  roman: { type: Type.STRING },
                  pronunciation: { type: Type.STRING },
                },
                required: ['tone', 'english', 'roman', 'pronunciation'],
              },
            },
          },
          required: ['summaryRoman', 'replies'],
        };

        for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']) {
          try {
            const response = await ai.models.generateContent({
              model: modelName,
              contents: `Input message or thought: "${input}"`,
              config: {
                abortSignal: AbortSignal.timeout(7500),
                systemInstruction:
                  'You help Urdu/Hindi speakers reply cleanly to English WhatsApp messages, emails, or client texts. If user pasted an English message, explain its exact meaning in simple Roman Urdu, then provide 3 ready replies (1: Polite & Formal, 2: Friendly & Natural, 3: Short & Direct) with Roman Urdu meaning and easy spoken pronunciation. If user wrote Roman Urdu idea, translate and give the 3 English reply styles.',
                ...(modelName === 'gemini-4-hydrogen' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
                responseMimeType: 'application/json',
                responseSchema: schema,
              },
            });
            const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
            if (Array.isArray(parsed.replies)) {
              res.json(parsed);
              return;
            }
          } catch (err) {
            if (isTransientDemandError(err)) geminiTutorCooldownUntil = Date.now() + 2 * 60 * 1000;
          }
        }
      } else if (mode === 'diary-check') {
        const schema = {
          type: Type.OBJECT,
          properties: {
            correctedEnglish: { type: Type.STRING, description: 'Natural, grammatical English version of the diary entry.' },
            praiseRoman: { type: Type.STRING, description: 'Encouraging remark in Roman Urdu.' },
            feedbackRoman: { type: Type.STRING, description: 'Clear simple explanation of 1-2 improvements in Roman Urdu.' },
            betterWords: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  from: { type: Type.STRING },
                  to: { type: Type.STRING },
                  whyRoman: { type: Type.STRING },
                },
                required: ['from', 'to', 'whyRoman'],
              },
            },
          },
          required: ['correctedEnglish', 'praiseRoman', 'feedbackRoman', 'betterWords'],
        };

        for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']) {
          try {
            const response = await ai.models.generateContent({
              model: modelName,
              contents: `Student daily diary note: "${input}"`,
              config: {
                abortSignal: AbortSignal.timeout(7500),
                systemInstruction:
                  'You are a supportive English coach reviewing a learner daily speaking/writing diary (which may mix simple English and Roman Urdu). Fix grammar gently, keep their meaning natural and modern, praise their effort in Roman Urdu, explain improvements kindly, and list up to 3 word/phrase upgrades.',
                ...(modelName === 'gemini-4-hydrogen' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
                responseMimeType: 'application/json',
                responseSchema: schema,
              },
            });
            const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
            if (typeof parsed.correctedEnglish === 'string') {
              res.json(parsed);
              return;
            }
          } catch (err) {
            if (isTransientDemandError(err)) geminiTutorCooldownUntil = Date.now() + 2 * 60 * 1000;
          }
        }
      } else {
        // two-way live voice/text translator
        const schema = {
          type: Type.OBJECT,
          properties: {
            sourceLang: { type: Type.STRING },
            englishText: { type: Type.STRING },
            romanText: { type: Type.STRING },
            spokenGuide: { type: Type.STRING },
            naturalTipRoman: { type: Type.STRING },
          },
          required: ['sourceLang', 'englishText', 'romanText', 'spokenGuide', 'naturalTipRoman'],
        };

        for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']) {
          try {
            const response = await ai.models.generateContent({
              model: modelName,
              contents: `Translate two-way between English and Roman Urdu/Urdu/Hindi: "${input}"`,
              config: {
                abortSignal: AbortSignal.timeout(7500),
                systemInstruction:
                  'Detect if the input is English or Urdu/Hindi/Roman Urdu. Always return BOTH: natural modern conversational English (`englishText`), natural Roman Urdu (`romanText`), syllable pronunciation guide (`spokenGuide`), and 1 quick tip in Roman Urdu (`naturalTipRoman`).',
                ...(modelName === 'gemini-4-hydrogen' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
                responseMimeType: 'application/json',
                responseSchema: schema,
              },
            });
            const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
            if (typeof parsed.englishText === 'string') {
              res.json(parsed);
              return;
            }
          } catch (err) {
            if (isTransientDemandError(err)) geminiTutorCooldownUntil = Date.now() + 2 * 60 * 1000;
          }
        }
      }
    }

    // Free MyMemory fallback when Gemini key unavailable or throttled
    let translated = input;
    try {
      const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(input.slice(0, 450))}&langpair=${encodeURIComponent('Autodetect|en')}`;
      const mmRes = await fetch(mmUrl, { signal: AbortSignal.timeout(5000) });
      if (mmRes.ok) {
        const mmData = (await mmRes.json()) as { responseData?: { translatedText?: string } };
        if (mmData.responseData?.translatedText) translated = mmData.responseData.translatedText;
      }
    } catch {
      // keep input
    }

    if (mode === 'reply-helper') {
      res.json({
        summaryRoman: `Aapke message ka khulasa: "${input.slice(0, 120)}"`,
        replies: [
          {
            tone: 'Polite & Formal',
            english: `Thank you for your message. ${translated === input ? 'I will get back to you shortly.' : translated}`,
            roman: 'Aapke paigham ka shukriya. Main jald jawab doonga.',
            pronunciation: 'Thank yoo for yor mes-ij.',
          },
          {
            tone: 'Friendly & Natural',
            english: 'Got it, thanks! Sounds good to me.',
            roman: 'Samajh gaya, shukriya! Mujhe theek lagta hai.',
            pronunciation: 'Got it, thanks! Soundz gud tu mee.',
          },
          {
            tone: 'Short & Clear',
            english: 'Sure, no problem at all.',
            roman: 'Bilkul, koi masla nahi.',
            pronunciation: 'Shoor, no prob-lum at awl.',
          },
        ],
      });
      return;
    }

    if (mode === 'diary-check') {
      const polished =
        translated.charAt(0).toUpperCase() + translated.slice(1) + (/[.!?]$/.test(translated) ? '' : '.');
      res.json({
        correctedEnglish: polished,
        praiseRoman: 'Shabash! Rozana apni baat English mein likhna fluency badhane ka sabse tez tareeqa hai.',
        feedbackRoman: 'Aapka khayal bilkul clear hai. Roz 2-3 naye action words (e.g. "completed", "met", "learned") zaroor shamil karein.',
        betterWords: [
          { from: 'very good', to: 'wonderful / awesome', whyRoman: 'Natural conversational English mein zyada achha lagta hai' },
        ],
      });
      return;
    }

    res.json({
      sourceLang: 'auto',
      englishText: translated,
      romanText: input,
      spokenGuide: 'Audio button dabaa kar natural lehja sunein',
      naturalTipRoman: 'Hamesha chhote aur saaf jumle bolein — aawaz confidence se nikaalein.',
    });
  } catch {
    res.status(503).json({ error: 'Smart Assistant abhi busy hai — dobara try karein.' });
  }
});

// SpeakUp Photo / Menu / Medicine / Signboard Scanner (Gemini Vision)
app.post('/api/ai/scan-image', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      imageDataUrl?: unknown;
      focusQuestion?: unknown;
    };
    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    const focusQuestion = typeof body.focusQuestion === 'string' ? body.focusQuestion.trim().slice(0, 200) : '';

    const commaIdx = imageDataUrl.indexOf(',');
    if (!imageDataUrl.startsWith('data:image/') || commaIdx <= 0) {
      res.status(400).json({ error: 'Koi saaf photo ya screenshot chunein.' });
      return;
    }

    const header = imageDataUrl.slice(0, commaIdx);
    const base64Data = imageDataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;]+);/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({ error: 'Photo scan ke liye GEMINI_API_KEY configured nahi hai.' });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 15000,
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const scanSchema = {
      type: Type.OBJECT,
      properties: {
        extractedText: { type: Type.STRING, description: 'Main English text seen in the photo.' },
        mainMeaningRoman: { type: Type.STRING, description: 'Clear Roman Urdu translation of the text.' },
        summaryRoman: { type: Type.STRING, description: 'Simple practical explanation of what this label/menu/sign means for the user.' },
        keyWords: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              english: { type: Type.STRING },
              spokenAs: { type: Type.STRING },
              meaningRoman: { type: Type.STRING },
            },
            required: ['english', 'spokenAs', 'meaningRoman'],
          },
        },
        usefulPhraseEnglish: { type: Type.STRING, description: '1 ready English sentence user can speak in this situation.' },
        usefulPhraseRoman: { type: Type.STRING, description: 'Roman Urdu meaning of usefulPhraseEnglish.' },
      },
      required: ['extractedText', 'mainMeaningRoman', 'summaryRoman', 'keyWords', 'usefulPhraseEnglish', 'usefulPhraseRoman'],
    };

    const promptText = focusQuestion
      ? `Read all English words/labels in this photo and explain them clearly in Roman Urdu. Focus on: ${focusQuestion}`
      : 'Read the English text in this photo (menu, signboard, medicine bottle, letter, receipt, or book page), translate into easy Roman Urdu, break down up to 5 key words with easy pronunciation, and give 1 useful English sentence the user can speak right now.';

    let lastErr: unknown;
    for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: {
            parts: [
              { text: promptText },
              { inlineData: { mimeType, data: base64Data } },
            ],
          },
          config: {
            abortSignal: AbortSignal.timeout(14000),
            ...(modelName === 'gemini-4-hydrogen' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            responseMimeType: 'application/json',
            responseSchema: scanSchema,
          },
        });

        const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
        if (typeof parsed.extractedText === 'string') {
          res.json(parsed);
          return;
        }
      } catch (err) {
        lastErr = err;
      }
    }

    res.status(503).json({
      error: extractCleanErrorMessage(lastErr) || 'Photo scan nahi ho saki — dobara saaf photo try karein.',
    });
  } catch (err) {
    res.status(500).json({ error: extractCleanErrorMessage(err) });
  }
});

app.use((req: Request, res: Response, next) => {
  if (req.path === '/dev-sw.js' || req.path === '/sw.js') {
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (req.path === '/manifest.webmanifest') {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  next();
});

const server = http.createServer(app);
attachMovieRoutes(app);
attachSpeakerRoomServer(app, server);

async function startServer(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('manifest.webmanifest') ||
            filePath.endsWith('index.html')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`CZ Chat server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
