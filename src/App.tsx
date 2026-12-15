import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Columns2,
  CornerDownLeft,
  Eye,
  EyeOff,
  FileText,
  Languages,
  List,
  Mic,
  Moon,
  PhoneCall,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ApkInstallModal, OfflineStatusBanner } from './components/book/ApkInstallModal';
import { BookPageView } from './components/book/BookPageView';
import { ChapterIndexDrawer } from './components/book/ChapterIndexDrawer';
import { LiveFriendCallModal } from './components/book/LiveFriendCallModal';
import { PocketTutorModal } from './components/book/PocketTutorModal';
import { SpeakingStatusBar, VoiceSettingsModal } from './components/book/VoiceSettingsModal';
import { WordInspectorBar } from './components/book/WordInspectorBar';
import { type HubCategory, SpeakUpHubModal } from './components/hub/SpeakUpHubModal';
import { BOOK_PAGES, TOTAL_BOOK_PAGES } from './data/bookPages';
import {
  getSelectedVoiceId,
  getSpeechEngineMode,
  NATURAL_VOICE_OPTIONS,
  NaturalVoiceId,
  playPageTurnSound,
  SpeechEngineMode,
  stopSpeaking,
} from './lib/speechEngine';

const STORAGE_KEY_PAGE = 'lafz_kitab_current_page_v1';
const STORAGE_KEY_BOOKMARKS = 'lafz_kitab_bookmarks_v1';
const STORAGE_KEY_WORDS = 'lafz_kitab_saved_words_v1';
const STORAGE_KEY_PRACTICED = 'lafz_kitab_practiced_v1';
const STORAGE_KEY_STUDY_DAY = 'lafz_kitab_study_day_v1';
const STORAGE_KEY_COMPLETED_DAYS = 'lafz_kitab_completed_days_v1';
const STORAGE_KEY_DARK = 'lafz_kitab_dark_mode_v1';

function readInitialNumber(key: string, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= TOTAL_BOOK_PAGES) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return fallback;
}

function readInitialArray<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [currentPage, setCurrentPage] = useState<number>(() =>
    readInitialNumber(STORAGE_KEY_PAGE, 1)
  );
  const [lastReadPage, setLastReadPage] = useState<number>(() =>
    readInitialNumber(STORAGE_KEY_PAGE, 1)
  );
  const [bookmarks, setBookmarks] = useState<number[]>(() =>
    readInitialArray<number>(STORAGE_KEY_BOOKMARKS)
  );
  const [savedWords, setSavedWords] = useState<string[]>(() =>
    readInitialArray<string>(STORAGE_KEY_WORDS)
  );
  const [practicedSentences, setPracticedSentences] = useState<string[]>(() =>
    readInitialArray<string>(STORAGE_KEY_PRACTICED)
  );
  const [studyDay, setStudyDay] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY_STUDY_DAY);
      const parsed = raw ? Number(raw) : NaN;
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 365) {
        return parsed;
      }
    } catch {
      // ignore
    }
    return 1;
  });
  const [completedStudyDays, setCompletedStudyDays] = useState<number[]>(() =>
    readInitialArray<number>(STORAGE_KEY_COMPLETED_DAYS)
  );
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY_DARK) === 'true';
    } catch {
      return false;
    }
  });

  const [highlightSilent, setHighlightSilent] = useState(true);
  const [showTranslations, setShowTranslations] = useState(true);
  const [ruledPaper, setRuledPaper] = useState(true);
  const [speechRate, setSpeechRate] = useState<0.75 | 1>(1);
  const [voiceId, setVoiceId] = useState<NaturalVoiceId>(() => getSelectedVoiceId());
  const [speechMode, setSpeechMode] = useState<SpeechEngineMode>(() => getSpeechEngineMode());
  const [pageSoundOn, setPageSoundOn] = useState(true);
  const [spreadMode, setSpreadMode] = useState(true);

  const [indexOpen, setIndexOpen] = useState(false);
  const [apkModalOpen, setApkModalOpen] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [tutorModalOpen, setTutorModalOpen] = useState(false);
  const [friendCallOpen, setFriendCallOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [hubInitialCat, setHubInitialCat] = useState<HubCategory>('speak');
  const [viewToolsOpen, setViewToolsOpen] = useState(false);
  const [pageSearchInput, setPageSearchInput] = useState('');
  const [inspectedWord, setInspectedWord] = useState<string | null>(null);
  const [flipKey, setFlipKey] = useState(0);

  // Play-Store 3D page-curl & finger-follow drag state (supports slow drag + fast flick)
  const swipeStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    active: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);
  const bookStageRef = useRef<HTMLDivElement | null>(null);
  const turnTimerRef = useRef<number | null>(null);
  const [isSwiping, setIsSwiping] = useState(false);
  const [dragRatio, setDragRatio] = useState(0); // -1 (dragging next) .. +1 (dragging prev)
  const [turnOverlay, setTurnOverlay] = useState<{
    key: number;
    dir: 'next' | 'prev';
    spread: boolean;
    leavingLeft: (typeof BOOK_PAGES)[number];
    leavingRight: (typeof BOOK_PAGES)[number] | null;
  } | null>(null);

  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      window.localStorage.setItem(STORAGE_KEY_DARK, String(darkMode));
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_PAGE, String(currentPage));
      if (currentPage > 1) {
        setLastReadPage(currentPage);
      }
    } catch {
      // ignore
    }
  }, [currentPage]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_BOOKMARKS, JSON.stringify(bookmarks));
    } catch {
      // ignore
    }
  }, [bookmarks]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_WORDS, JSON.stringify(savedWords));
    } catch {
      // ignore
    }
  }, [savedWords]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY_PRACTICED,
        JSON.stringify(practicedSentences)
      );
    } catch {
      // ignore
    }
  }, [practicedSentences]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_STUDY_DAY, String(studyDay));
    } catch {
      // ignore
    }
  }, [studyDay]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY_COMPLETED_DAYS,
        JSON.stringify(completedStudyDays)
      );
    } catch {
      // ignore
    }
  }, [completedStudyDays]);

  // In desktop 2-page spread mode, page 1 (cover) is single, then spreads are (2,3), (4,5), ...
  const useTwoPageSpread = isDesktop && spreadMode && currentPage > 1;

  const pageStep = useTwoPageSpread ? 2 : 1;

  const leftPageNumber = useMemo(() => {
    if (!useTwoPageSpread) return currentPage;
    return currentPage % 2 === 0 ? currentPage : currentPage - 1;
  }, [currentPage, useTwoPageSpread]);

  const leftPage = useMemo(
    () => BOOK_PAGES.find((p) => p.pageNumber === leftPageNumber) || BOOK_PAGES[0],
    [leftPageNumber]
  );

  const rightPage = useMemo(() => {
    if (!useTwoPageSpread) return null;
    return BOOK_PAGES.find((p) => p.pageNumber === leftPageNumber + 1) || null;
  }, [leftPageNumber, useTwoPageSpread]);

  const prevPeekPage = useMemo(() => {
    if (currentPage <= 1) return null;
    const prevNum = useTwoPageSpread ? Math.max(1, leftPageNumber - 1) : currentPage - 1;
    return BOOK_PAGES.find((p) => p.pageNumber === prevNum) || BOOK_PAGES[0];
  }, [currentPage, leftPageNumber, useTwoPageSpread]);

  const goToPage = useCallback(
    (targetPage: number, dir?: 'next' | 'prev') => {
      const clamped = Math.max(1, Math.min(TOTAL_BOOK_PAGES, targetPage));
      if (clamped === currentPage) return;

      const resolvedDir = dir || (clamped > currentPage ? 'next' : 'prev');
      const isStepTurn = Math.abs(clamped - currentPage) <= 2;

      if (turnTimerRef.current) {
        window.clearTimeout(turnTimerRef.current);
      }

      if (isStepTurn) {
        const nextKey = flipKey + 1;
        setTurnOverlay({
          key: nextKey,
          dir: resolvedDir,
          spread: useTwoPageSpread && clamped > 1,
          leavingLeft: leftPage,
          leavingRight: rightPage,
        });
        turnTimerRef.current = window.setTimeout(() => {
          setTurnOverlay(null);
        }, 480);
      } else {
        setTurnOverlay(null);
      }

      stopSpeaking();
      setInspectedWord(null);
      setFlipKey((k) => k + 1);
      setCurrentPage(clamped);

      if (pageSoundOn) {
        playPageTurnSound();
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [currentPage, flipKey, leftPage, pageSoundOn, rightPage, useTwoPageSpread]
  );

  const handleNext = useCallback(() => {
    if (currentPage === 1) {
      goToPage(2, 'next');
      return;
    }
    const nextTarget = Math.min(TOTAL_BOOK_PAGES, leftPageNumber + pageStep);
    if (nextTarget > currentPage) {
      goToPage(nextTarget, 'next');
    }
  }, [currentPage, goToPage, leftPageNumber, pageStep]);

  const handlePrev = useCallback(() => {
    if (currentPage <= 1) return;
    if (useTwoPageSpread && leftPageNumber <= 2) {
      goToPage(1, 'prev');
      return;
    }
    const prevTarget = Math.max(1, leftPageNumber - pageStep);
    goToPage(prevTarget, 'prev');
  }, [currentPage, goToPage, leftPageNumber, pageStep, useTwoPageSpread]);

  // Keyboard arrow navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight') {
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        handlePrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, handlePrev]);

  const toggleBookmark = useCallback((pageNum: number) => {
    setBookmarks((prev) =>
      prev.includes(pageNum)
        ? prev.filter((p) => p !== pageNum)
        : [...prev, pageNum].sort((a, b) => a - b)
    );
  }, []);

  const toggleSaveWord = useCallback((word: string) => {
    const clean = word.trim();
    if (!clean) return;
    setSavedWords((prev) => {
      const exists = prev.some((w) => w.toLowerCase() === clean.toLowerCase());
      return exists
        ? prev.filter((w) => w.toLowerCase() !== clean.toLowerCase())
        : [clean, ...prev];
    });
  }, []);

  const markSentencePracticed = useCallback((sentence: string) => {
    const clean = sentence.trim();
    if (!clean) return;
    setPracticedSentences((prev) => {
      if (prev.includes(clean)) return prev;
      return [clean, ...prev];
    });
  }, []);

  const handleCompleteStudyDay = useCallback((day: number) => {
    setCompletedStudyDays((prev) =>
      prev.includes(day) ? prev : [...prev, day].sort((a, b) => a - b)
    );
    setStudyDay((curr) => (day === curr && curr < 365 ? curr + 1 : curr));
  }, []);

  // Unified Touch + Mouse Play-Store 3D page-curl drag & flick handlers
  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('input, textarea, select, button, a')) return;
    swipeStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      active: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!swipeStartRef.current) return;
    const dx = e.clientX - swipeStartRef.current.x;
    const dy = e.clientY - swipeStartRef.current.y;

    if (!swipeStartRef.current.active) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        swipeStartRef.current.active = true;
        setIsSwiping(true);
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // ignore
        }
      } else if (Math.abs(dy) > 14) {
        // User is scrolling vertically; release horizontal curl lock
        swipeStartRef.current = null;
        return;
      } else {
        return;
      }
    }

    const width = bookStageRef.current?.clientWidth || 380;
    const maxRange = Math.max(220, width * 0.5);
    let ratio = Math.max(-1, Math.min(1, dx / maxRange));
    if (ratio < 0 && !(useTwoPageSpread ? leftPageNumber + 1 < TOTAL_BOOK_PAGES : currentPage < TOTAL_BOOK_PAGES)) {
      ratio = ratio * 0.14;
    }
    if (ratio > 0 && currentPage <= 1) {
      ratio = ratio * 0.14;
    }
    setDragRatio(ratio);
  };

  const finishPointerDrag = (e?: React.PointerEvent) => {
    if (!swipeStartRef.current) return;
    const start = swipeStartRef.current;
    const wasActive = start.active;
    if (wasActive) {
      suppressNextClickRef.current = true;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 130);
    }

    let shouldNext = dragRatio <= -0.1;
    let shouldPrev = dragRatio >= 0.1;

    if (e && wasActive) {
      const dx = e.clientX - start.x;
      const dt = Math.max(16, performance.now() - start.time);
      const velocity = Math.abs(dx) / dt;
      if (velocity > 0.3 && Math.abs(dx) > 20) {
        shouldNext = dx < 0;
        shouldPrev = dx > 0;
      }
    }

    if (shouldNext) {
      handleNext();
    } else if (shouldPrev) {
      handlePrev();
    }
    swipeStartRef.current = null;
    setIsSwiping(false);
    setDragRatio(0);
  };

  const quickTargets = useMemo(() => {
    const ch1Page =
      BOOK_PAGES.find((p) => p.partName.includes('Chapter 1 (Start Here)'))?.pageNumber || 3;
    const vowelsThePage =
      BOOK_PAGES.find((p) => p.kind === 'pronunciation-master')?.pageNumber || 7;
    const pronunciationPage =
      BOOK_PAGES.filter((p) => p.kind === 'pronunciation-master')[1]?.pageNumber ||
      vowelsThePage + 1;
    const funnyPostersPage =
      BOOK_PAGES.find((p) => p.kind === 'funny-posters-gallery')?.pageNumber || 9;
    const visualAlbumPage =
      BOOK_PAGES.filter((p) => p.kind === 'funny-posters-gallery')[1]?.pageNumber ||
      funnyPostersPage + 1;
    const fastAndHiPage =
      BOOK_PAGES.find((p) => p.partName.startsWith('Part 1 · English Kaise'))?.pageNumber || 11;
    const doctorsPage =
      BOOK_PAGES.find((p) => p.kind === 'doctors-guide')?.pageNumber || 37;
    const bodyPartsPage =
      BOOK_PAGES.find((p) => p.kind === 'body-parts-guide')?.pageNumber || 47;
    const grammarPage =
      BOOK_PAGES.find((p) => p.partName.includes('Grammar'))?.pageNumber || 55;
    const sentencesPage =
      BOOK_PAGES.find((p) => p.partName.startsWith('Volume 8A'))?.pageNumber || 74;
    const dictionaryPage =
      BOOK_PAGES.find((p) => p.partName.startsWith('Volume 9'))?.pageNumber || 130;
    const diaryPage =
      BOOK_PAGES.find((p) => p.kind === 'notebook-back')?.pageNumber || 225;
    const studyPlanPage =
      BOOK_PAGES.find((p) => p.kind === 'study-plan')?.pageNumber || 226;
    const realStoriesPage =
      BOOK_PAGES.find((p) => p.kind === 'novel-story')?.pageNumber || TOTAL_BOOK_PAGES;
    return {
      ch1Page,
      vowelsThePage,
      pronunciationPage,
      funnyPostersPage,
      visualAlbumPage,
      fastAndHiPage,
      doctorsPage,
      bodyPartsPage,
      grammarPage,
      sentencesPage,
      dictionaryPage,
      diaryPage,
      studyPlanPage,
      realStoriesPage,
    };
  }, []);

  const openHubWithCategory = useCallback((cat: HubCategory = 'speak') => {
    setHubInitialCat(cat);
    setHubOpen(true);
  }, []);

  const subjectStrip = useMemo(() => {
    return [
      { label: 'Shuruat', page: quickTargets.ch1Page, dot: '#0284C7' },
      { label: 'Vowels & The', page: quickTargets.vowelsThePage, dot: '#0D9488' },
      { label: 'Pronunciation', page: quickTargets.pronunciationPage, dot: '#0369A1' },
      { label: 'Funny Posters', page: quickTargets.funnyPostersPage, dot: '#E11D48' },
      { label: 'Visual Album', page: quickTargets.visualAlbumPage, dot: '#D97706' },
      { label: 'Fast & Dost Hi', page: quickTargets.fastAndHiPage, dot: '#059669' },
      { label: 'Doctors & Body', page: quickTargets.doctorsPage, dot: '#F43F5E' },
      { label: 'Daily Sentences', page: quickTargets.sentencesPage, dot: '#4F46E5' },
      { label: 'Grammar', page: quickTargets.grammarPage, dot: '#7C3AED' },
      { label: 'A–Z Lughat', page: quickTargets.dictionaryPage, dot: '#0891B2' },
      { label: 'Daily Test', page: quickTargets.studyPlanPage, dot: '#EA580C' },
      { label: 'Real Stories', page: quickTargets.realStoriesPage, dot: '#15803D' },
      { label: 'My Diary', page: quickTargets.diaryPage, dot: '#9333EA' },
    ];
  }, [quickTargets]);

  const activeSubjectPage = useMemo(() => {
    const sorted = [...subjectStrip].sort((a, b) => a.page - b.page);
    let best = sorted[0]?.page || 1;
    for (const s of sorted) {
      if (currentPage >= s.page) best = s.page;
    }
    return best;
  }, [currentPage, subjectStrip]);

  const handleTopPageSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(pageSearchInput);
    if (!Number.isFinite(num) || num < 1) return;
    goToPage(Math.round(num));
    setPageSearchInput('');
  };

  const canGoPrev = currentPage > 1;
  const canGoNext = useTwoPageSpread
    ? leftPageNumber + 1 < TOTAL_BOOK_PAGES
    : currentPage < TOTAL_BOOK_PAGES;

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F4EF] dark:bg-[#0B0F17] text-[#0F172A] dark:text-[#F8FAFC] transition-colors">
      {/* Calm 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 border-b border-[#E2DDD2] dark:border-[#1E293B] bg-[#FFFCF5]/95 dark:bg-[#0F172A]/95 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto h-full px-3 sm:px-8 flex items-center justify-between gap-2 sm:gap-4">
          {/* Zone 1: Single-line 3D Logo + Wordmark */}
          <button
            type="button"
            onClick={() => goToPage(1)}
            className="inline-flex items-center gap-2.5 font-book text-lg sm:text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#FFFCF5] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/src/assets/images/speakup_3d_app_icon_1797245363053.jpg"
              alt="SpeakUp 3D Icon"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-[#CBD5E1] dark:border-[#334155] shadow-sm shrink-0"
            />
            <span>SpeakUp</span>
          </button>

          {/* Zone 2: Concise Single-line Navigation Links */}
          <nav
            aria-label="Book chapters"
            className="hidden lg:flex items-center gap-5 text-sm font-medium text-[#475569] dark:text-[#94A3B8]"
          >
            {[
              { label: 'Vowels & The', page: quickTargets.vowelsThePage },
              { label: 'Pronunciation', page: quickTargets.pronunciationPage },
              { label: 'Funny & Visual', page: quickTargets.funnyPostersPage },
              { label: 'Daily Test', page: quickTargets.studyPlanPage },
              { label: 'A–Z Lughat', page: quickTargets.dictionaryPage },
              { label: 'Real Stories', page: quickTargets.realStoriesPage },
            ].map((nav) => (
              <button
                key={nav.label}
                type="button"
                onClick={() => goToPage(nav.page)}
                className="hover:text-[#0284C7] dark:hover:text-[#38BDF8] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {nav.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Direct AI Friend Call + Hub + Page Search + Fehrist */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setFriendCallOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs sm:text-sm font-bold shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>AI Call</span>
            </button>

            <button
              type="button"
              onClick={() => openHubWithCategory('speak')}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#FDE047]" />
              <span className="hidden xs:inline">All Tools Hub</span>
              <span className="xs:hidden">Hub</span>
            </button>

            <form onSubmit={handleTopPageSearch} className="hidden sm:flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={TOTAL_BOOK_PAGES}
                value={pageSearchInput}
                onChange={(e) => setPageSearchInput(e.target.value)}
                placeholder={`1–${TOTAL_BOOK_PAGES}`}
                aria-label="Search page number"
                className="w-20 h-[36px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-xs font-formula tabular-nums focus:outline-none focus:border-[#0284C7]"
              />
              <button
                type="submit"
                aria-label="Jump to page number"
                className="h-[36px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#1E293B] hover:border-[#0284C7] text-xs font-semibold inline-flex items-center cursor-pointer"
              >
                <CornerDownLeft className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
              </button>
            </form>

            <button
              type="button"
              onClick={() => setIndexOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#0F172A] dark:bg-[#1E293B] hover:bg-[#1E293B] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <List className="w-4 h-4" />
              <span className="hidden sm:inline">Fehrist</span>
            </button>
          </div>
        </div>
      </header>

      {/* Clean Editorial Subject Strip */}
      <div className="border-b border-[#E2DDD2] dark:border-[#1E293B] bg-[#FAF8F3] dark:bg-[#0D131F]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-8 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {subjectStrip.map((sub) => {
            const isActive = activeSubjectPage === sub.page && currentPage > 2;
            return (
              <button
                key={sub.label}
                type="button"
                onClick={() => goToPage(sub.page)}
                className={`inline-flex items-center gap-1.5 min-h-[30px] px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-[#0F172A] dark:border-[#F8FAFC] shadow-xs'
                    : 'bg-white dark:bg-[#151B28] text-[#334155] dark:text-[#CBD5E1] border-[#DDD6C7] dark:border-[#263042] hover:border-[#0284C7]'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: sub.dot }}
                />
                <span>{sub.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Streamlined Reading Controls Bar */}
      <div className="border-b border-[#E2DDD2] dark:border-[#1E293B] bg-white/80 dark:bg-[#111827]/90">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-8 py-1.5 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTutorModalOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-md text-xs font-semibold border border-[#BAE6FD] dark:border-[#1E40AF] bg-[#F0F9FF] dark:bg-[#172554] text-[#0369A1] dark:text-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5" />
              <span>Translate &amp; Speak</span>
            </button>

            <button
              type="button"
              onClick={() => setVoiceModalOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-md text-xs font-semibold border border-[#A7F3D0] dark:border-[#065F46] bg-[#ECFDF5] dark:bg-[#064E3B] text-[#047857] dark:text-[#34D399] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>
                Voice:{' '}
                {speechMode === 'device'
                  ? 'Offline'
                  : (NATURAL_VOICE_OPTIONS.find((v) => v.id === voiceId)?.label.split(' ')[0] || 'Hamza')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSpeechRate((r) => (r === 1 ? 0.75 : 1))}
              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-[#E2E8F0] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
              <span>{speechRate === 0.75 ? 'Slow 0.75x' : '1x'}</span>
            </button>

            <button
              type="button"
              onClick={() => openHubWithCategory('games')}
              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-md text-xs font-semibold border border-[#FDE68A] dark:border-[#92400E] bg-[#FFFBEB] dark:bg-[#451A03]/50 text-[#B45309] dark:text-[#FBBF24] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Games &amp; Cricket</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setViewToolsOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium border whitespace-nowrap shrink-0 cursor-pointer ${
                viewToolsOpen
                  ? 'bg-[#0F172A] text-white border-[#0F172A] dark:bg-[#F8FAFC] dark:text-[#0F172A]'
                  : 'bg-white dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] border-[#CBD5E1] dark:border-[#334155]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Reading View</span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle day or night paper mode"
              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-[#E2E8F0] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-[#FBBF24]" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{darkMode ? 'Day' : 'Night'}</span>
            </button>

            <button
              type="button"
              onClick={() => setApkModalOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-md text-xs font-semibold border border-[#059669] bg-[#059669] hover:bg-[#047857] text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>GitHub APK</span>
            </button>
          </div>
        </div>

        {/* Expandable Secondary Reading View Controls */}
        {viewToolsOpen && (
          <div className="border-t border-[#E2DDD2] dark:border-[#1E293B] bg-[#FAF8F3] dark:bg-[#0F172A]">
            <div className="max-w-[1440px] mx-auto px-3 sm:px-8 py-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setHighlightSilent((v) => !v)}
                className={`min-h-[30px] px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                  highlightSilent
                    ? 'bg-[#FEF2F2] dark:bg-[#4C1D24]/50 border-[#FECACA] dark:border-[#9F1239] text-[#DC2626] dark:text-[#FB7185]'
                    : 'bg-white dark:bg-[#1E293B] border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8]'
                }`}
              >
                Silent Color: {highlightSilent ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                onClick={() => setShowTranslations((v) => !v)}
                className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                  showTranslations
                    ? 'bg-[#EFF6FF] dark:bg-[#172554] border-[#BFDBFE] dark:border-[#1E40AF] text-[#0284C7] dark:text-[#38BDF8]'
                    : 'bg-white dark:bg-[#1E293B] border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8]'
                }`}
              >
                {showTranslations ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>Roman Urdu: {showTranslations ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={() => setRuledPaper((v) => !v)}
                className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                  ruledPaper
                    ? 'bg-white dark:bg-[#1E293B] border-[#94A3B8] text-[#0F172A] dark:text-[#FFFCF5]'
                    : 'bg-transparent border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8]'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Copy Lines: {ruledPaper ? 'ON' : 'OFF'}</span>
              </button>

              {isDesktop && (
                <button
                  type="button"
                  onClick={() => setSpreadMode((v) => !v)}
                  className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-md text-xs font-medium border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-[#E2E8F0] cursor-pointer"
                >
                  <Columns2 className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span>{spreadMode ? '2-Page Book' : '1-Page Copy'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setPageSoundOn((v) => !v)}
                className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-md text-xs font-medium border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8] cursor-pointer"
              >
                {pageSoundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>Flip Sound: {pageSoundOn ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={() => goToPage(quickTargets.studyPlanPage)}
                className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-md text-xs font-semibold border border-[#BFDBFE] dark:border-[#1E40AF] bg-[#EFF6FF] dark:bg-[#172554] text-[#0284C7] dark:text-[#38BDF8] cursor-pointer"
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>Mission Day {studyDay}</span>
              </button>

              <button
                type="button"
                onClick={() => openHubWithCategory('stories')}
                className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-md text-xs font-semibold border border-[#DDD6FE] dark:border-[#6D28D9] bg-[#F5F3FF] dark:bg-[#2E1065] text-[#6D28D9] dark:text-[#C4B5FD] cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Natural English &amp; Statuses</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main Tactile Physical Book Stage (Finger Swipe / Edge Tap Ready) */}
      <main
        className={`flex-1 book-stage max-w-[1440px] w-full mx-auto px-2.5 sm:px-6 lg:px-8 py-4 sm:py-6 pb-20 ${
          isSwiping ? 'select-none' : 'select-text'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerDrag}
        onPointerCancel={finishPointerDrag}
        onClickCapture={(e) => {
          if (suppressNextClickRef.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        <div className="relative flex items-stretch gap-3">
          {/* Desktop Left Page-Turn Arrow */}
          <button
            type="button"
            onClick={handlePrev}
            disabled={!canGoPrev}
            aria-label="Previous page"
            className="hidden xl:flex items-center justify-center w-11 shrink-0 rounded-xl border border-[#CBD5E1] dark:border-[#1E293B] bg-[#FFFCF5]/85 dark:bg-[#151923]/85 text-[#0F172A] dark:text-[#F8FAFC] hover:bg-white dark:hover:bg-[#1E293B] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          {/* Physical Hardcover + Stacked Paper Edge Wrapper */}
          <div
            ref={bookStageRef}
            className="relative flex-1 min-w-0 book-stage"
          >
            {useTwoPageSpread ? (
              <div className="relative rounded-2xl p-1 sm:p-1.5 bg-gradient-to-b from-[#1E293B] to-[#0F172A] realistic-book-shell">
                <div className="relative grid grid-cols-2 gap-0 rounded-xl overflow-hidden border border-[#D4CBB9] dark:border-[#242A34] bg-[#E8E2D5] dark:bg-[#0F1319]">
                  {/* Left & Right outer edge quick-flip margins (no footer buttons needed) */}
                  {canGoPrev && (
                    <div
                      role="button"
                      tabIndex={-1}
                      aria-label="Tap left edge for previous page"
                      onClick={handlePrev}
                      className="absolute inset-y-0 left-0 w-4 sm:w-6 z-20 cursor-w-resize hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                    />
                  )}
                  {canGoNext && (
                    <div
                      role="button"
                      tabIndex={-1}
                      aria-label="Tap right edge for next page"
                      onClick={handleNext}
                      className="absolute inset-y-0 right-0 w-4 sm:w-6 z-20 cursor-e-resize hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                    />
                  )}

                  <div
                    style={{
                      transform:
                        dragRatio > 0
                          ? `perspective(2200px) rotateY(${Math.min(125, dragRatio * 140)}deg)`
                          : undefined,
                      transformOrigin: 'right center',
                      transition: dragRatio === 0 ? 'transform 220ms ease-out' : 'none',
                    }}
                    className="relative border-r border-[#D4CBB9] dark:border-[#242A34] z-10"
                  >
                    <BookPageView
                      page={leftPage}
                      highlightSilent={highlightSilent}
                      showTranslations={showTranslations}
                      ruledPaper={ruledPaper}
                      speechRate={speechRate}
                      isBookmarked={bookmarks.includes(leftPage.pageNumber)}
                      bookmarks={bookmarks}
                      savedWords={savedWords}
                      practicedSentences={practicedSentences}
                      lastReadPage={lastReadPage}
                      studyDay={studyDay}
                      completedStudyDays={completedStudyDays}
                      onToggleBookmark={toggleBookmark}
                      onInspectWord={setInspectedWord}
                      onRemoveSavedWord={toggleSaveWord}
                      onPracticeSuccess={markSentencePracticed}
                      onChangeStudyDay={setStudyDay}
                      onCompleteStudyDay={handleCompleteStudyDay}
                      onJumpToPage={(p) => goToPage(p)}
                      onNextPage={handleNext}
                      onOpenHub={openHubWithCategory}
                      onOpenFriendCall={() => setFriendCallOpen(true)}
                    />
                    {/* Book Spine Inner Crease Shadow */}
                    <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-black/14 via-black/5 to-transparent dark:from-black/45" />
                  </div>

                  <div
                    style={{
                      transform:
                        dragRatio < 0
                          ? `perspective(2200px) rotateY(${Math.max(-125, dragRatio * 140)}deg)`
                          : undefined,
                      transformOrigin: 'left center',
                      transition: dragRatio === 0 ? 'transform 220ms ease-out' : 'none',
                    }}
                    className="relative z-10"
                  >
                    {rightPage ? (
                      <>
                        <BookPageView
                          page={rightPage}
                          highlightSilent={highlightSilent}
                          showTranslations={showTranslations}
                          ruledPaper={ruledPaper}
                          speechRate={speechRate}
                          isBookmarked={bookmarks.includes(rightPage.pageNumber)}
                          bookmarks={bookmarks}
                          savedWords={savedWords}
                          practicedSentences={practicedSentences}
                          lastReadPage={lastReadPage}
                          studyDay={studyDay}
                          completedStudyDays={completedStudyDays}
                          onToggleBookmark={toggleBookmark}
                          onInspectWord={setInspectedWord}
                          onRemoveSavedWord={toggleSaveWord}
                          onPracticeSuccess={markSentencePracticed}
                          onChangeStudyDay={setStudyDay}
                          onCompleteStudyDay={handleCompleteStudyDay}
                          onJumpToPage={(p) => goToPage(p)}
                          onNextPage={handleNext}
                          onOpenHub={openHubWithCategory}
                          onOpenFriendCall={() => setFriendCallOpen(true)}
                        />
                        <div className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-black/14 via-black/5 to-transparent dark:from-black/45" />
                      </>
                    ) : (
                      <div className="h-full min-h-[560px] flex flex-col items-center justify-center p-8 text-center bg-[#FFFCF5] dark:bg-[#151923] text-[#475569] dark:text-[#94A3B8] space-y-3">
                        <BookOpen className="w-10 h-10 text-[#0284C7] dark:text-[#38BDF8]" />
                        <h3 className="font-book text-2xl font-bold text-[#0F172A] dark:text-[#FFFCF5]">
                          Kitab Mukammal Hui!
                        </h3>
                        <p className="text-sm max-w-sm">
                          Shabash! Aapne poori SpeakUp book ke aakhri safhe tak safar tay kar liya. Rozana Daily Mission &amp; Test jaari rakhein.
                        </p>
                        <button
                          type="button"
                          onClick={() => goToPage(1)}
                          className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0284C7] text-white text-xs font-semibold cursor-pointer"
                        >
                          Wapas Cover Par Jayein
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Center Spine Stitched Seam */}
                  <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-[3px] bg-gradient-to-r from-black/25 via-white/25 to-black/25 z-15" />

                  {/* Play-Store 3D Turning Leaf Overlay (2-Page Spread) */}
                  {turnOverlay && turnOverlay.spread && (
                    <div
                      key={turnOverlay.key}
                      className="pointer-events-none absolute inset-0 z-20"
                    >
                      <div className="absolute inset-0 bg-black/25 animate-under-shadow" />
                      <div
                        className={`book-leaf-3d absolute top-0 bottom-0 w-1/2 ${
                          turnOverlay.dir === 'next'
                            ? 'left-1/2 animate-leaf-next-spread'
                            : 'left-0 animate-leaf-prev-spread'
                        }`}
                      >
                        <div className="book-leaf-face absolute inset-0 overflow-hidden bg-[#FFFCF5] dark:bg-[#151923] border-l border-[#D4CBB9] dark:border-[#242A34] shadow-2xl">
                          <div className="p-6 sm:p-8 opacity-90 space-y-3">
                            <p className="text-xs font-semibold text-[#1E40AF] dark:text-[#60A5FA]">
                              {(turnOverlay.dir === 'next'
                                ? turnOverlay.leavingRight || turnOverlay.leavingLeft
                                : turnOverlay.leavingLeft
                              ).partName}
                            </p>
                            <h3 className="font-book text-2xl font-bold text-[#0F172A] dark:text-[#FFFCF5]">
                              {(turnOverlay.dir === 'next'
                                ? turnOverlay.leavingRight || turnOverlay.leavingLeft
                                : turnOverlay.leavingLeft
                              ).chapterTitle}
                            </h3>
                            <p className="text-sm text-[#475569] dark:text-[#94A3B8]">
                              {(turnOverlay.dir === 'next'
                                ? turnOverlay.leavingRight || turnOverlay.leavingLeft
                                : turnOverlay.leavingLeft
                              ).introRoman}
                            </p>
                          </div>
                          <div className="absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-black/15 to-transparent" />
                        </div>
                        <div className="book-leaf-back absolute inset-0 bg-[#F3EFE4] dark:bg-[#19202D] border border-[#D4CBB9] dark:border-[#242A34] shadow-2xl flex items-center justify-center">
                          <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black/20 to-transparent" />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="relative max-w-3xl mx-auto rounded-2xl p-1 sm:p-1.5 bg-gradient-to-b from-[#1E293B] to-[#0F172A] realistic-book-shell">
                <div className="relative rounded-xl overflow-hidden bg-[#F3EFE4] dark:bg-[#111622]">
                  {/* Edge quick-tap zones (swipe with finger anywhere OR tap outer paper margin!) */}
                  {canGoPrev && (
                    <div
                      role="button"
                      tabIndex={-1}
                      aria-label="Tap left edge for previous page"
                      onClick={handlePrev}
                      className="absolute inset-y-0 left-0 w-4 sm:w-6 z-20 cursor-w-resize"
                    />
                  )}
                  {canGoNext && (
                    <div
                      role="button"
                      tabIndex={-1}
                      aria-label="Tap right edge for next page"
                      onClick={handleNext}
                      className="absolute inset-y-0 right-0 w-4 sm:w-6 z-20 cursor-e-resize"
                    />
                  )}

                  {/* Underlying Next-Page Preview revealed when dragging forward */}
                  {dragRatio < -0.02 && canGoNext && (
                    <div className="pointer-events-none absolute inset-0 z-0 bg-[#F7F3E9] dark:bg-[#121722] flex flex-col justify-between p-6 border border-[#CBD5E1] dark:border-[#1E293B]">
                      <div className="space-y-2 opacity-85">
                        <p className="text-xs font-semibold text-[#1E40AF] dark:text-[#60A5FA]">
                          Page {Math.min(TOTAL_BOOK_PAGES, currentPage + 1)}
                        </p>
                        <h3 className="font-book text-2xl font-bold text-[#0F172A] dark:text-[#FFFCF5]">
                          {BOOK_PAGES[Math.min(BOOK_PAGES.length - 1, currentPage)]?.chapterTitle}
                        </h3>
                        <p className="text-xs text-[#475569] dark:text-[#94A3B8] line-clamp-3">
                          {BOOK_PAGES[Math.min(BOOK_PAGES.length - 1, currentPage)]?.introRoman}
                        </p>
                      </div>
                      <div
                        className="absolute inset-0 bg-black pointer-events-none"
                        style={{ opacity: Math.max(0, 0.25 + dragRatio * 0.22) }}
                      />
                    </div>
                  )}

                  {/* Underlying Previous-Page Preview revealed when dragging right (backwards) */}
                  {dragRatio > 0.02 && prevPeekPage && (
                    <div className="pointer-events-none absolute inset-0 z-0 bg-[#F7F3E9] dark:bg-[#121722] flex flex-col justify-between p-6 border border-[#CBD5E1] dark:border-[#1E293B]">
                      <div className="space-y-2 opacity-90">
                        <p className="text-xs font-semibold text-[#1E40AF] dark:text-[#60A5FA]">
                          Page {prevPeekPage.pageNumber}
                        </p>
                        <h3 className="font-book text-2xl font-bold text-[#0F172A] dark:text-[#FFFCF5]">
                          {prevPeekPage.chapterTitle}
                        </h3>
                        <p className="text-xs text-[#475569] dark:text-[#94A3B8] line-clamp-3">
                          {prevPeekPage.introRoman}
                        </p>
                      </div>
                      <div
                        className="absolute inset-0 bg-black pointer-events-none"
                        style={{ opacity: Math.max(0, 0.24 - dragRatio * 0.22) }}
                      />
                    </div>
                  )}

                  {/* Active Single Page with realistic finger-follow 3D curl */}
                  <div
                    style={{
                      transform:
                        dragRatio !== 0
                          ? dragRatio < 0
                            ? `perspective(1900px) rotateY(${Math.max(-115, dragRatio * 125)}deg) skewY(${Math.max(-2.5, dragRatio * 2.5)}deg)`
                            : `perspective(1900px) rotateY(${Math.min(35, dragRatio * 38)}deg) translateX(${Math.min(180, dragRatio * 230)}px)`
                          : undefined,
                      transformOrigin: 'left center',
                      transition: dragRatio === 0 ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none',
                    }}
                    className={`relative z-10 book-leaf-3d ${
                      dragRatio === 0 && turnOverlay && !turnOverlay.spread && turnOverlay.dir === 'prev'
                        ? 'animate-leaf-prev-single'
                        : ''
                    }`}
                  >
                    <BookPageView
                      page={leftPage}
                      highlightSilent={highlightSilent}
                      showTranslations={showTranslations}
                      ruledPaper={ruledPaper}
                      speechRate={speechRate}
                      isBookmarked={bookmarks.includes(leftPage.pageNumber)}
                      bookmarks={bookmarks}
                      savedWords={savedWords}
                      practicedSentences={practicedSentences}
                      lastReadPage={lastReadPage}
                      studyDay={studyDay}
                      completedStudyDays={completedStudyDays}
                      onToggleBookmark={toggleBookmark}
                      onInspectWord={setInspectedWord}
                      onRemoveSavedWord={toggleSaveWord}
                      onPracticeSuccess={markSentencePracticed}
                      onChangeStudyDay={setStudyDay}
                      onCompleteStudyDay={handleCompleteStudyDay}
                      onJumpToPage={(p) => goToPage(p)}
                      onNextPage={handleNext}
                      onOpenHub={openHubWithCategory}
                      onOpenFriendCall={() => setFriendCallOpen(true)}
                    />

                    {/* Spine binding shadow on left edge of open page */}
                    {leftPage.pageNumber > 1 && (
                      <div className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-black/10 to-transparent dark:from-black/35" />
                    )}

                    {/* Dynamic paper curl highlight & shadow while dragging */}
                    {dragRatio < -0.02 && (
                      <div
                        className="pointer-events-none absolute inset-y-0 right-0 w-20 bg-gradient-to-l from-black/25 via-white/15 to-transparent"
                        style={{ opacity: Math.min(1, Math.abs(dragRatio) * 1.5) }}
                      />
                    )}
                    {dragRatio > 0.02 && (
                      <div
                        className="pointer-events-none absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-black/25 via-white/15 to-transparent"
                        style={{ opacity: Math.min(1, Math.abs(dragRatio) * 1.5) }}
                      />
                    )}
                  </div>

                  {/* Single-Page Leaving Leaf Overlay (Play-Store forward page turn) */}
                  {turnOverlay && !turnOverlay.spread && turnOverlay.dir === 'next' && (
                    <div
                      key={turnOverlay.key}
                      className="pointer-events-none absolute inset-0 z-20"
                    >
                      <div className="absolute inset-0 bg-black/25 animate-under-shadow" />
                      <div className="book-leaf-3d absolute inset-0 animate-leaf-next-single rounded-xl overflow-hidden bg-[#FFFCF5] dark:bg-[#151923] border border-[#CBD5E1] dark:border-[#1E293B] p-6 sm:p-8 shadow-2xl">
                        <div className="space-y-2 opacity-90">
                          <p className="text-xs font-semibold text-[#1E40AF] dark:text-[#60A5FA]">
                            {turnOverlay.leavingLeft.partName} · Page {turnOverlay.leavingLeft.pageNumber}
                          </p>
                          <h3 className="font-book text-2xl font-bold text-[#0F172A] dark:text-[#FFFCF5]">
                            {turnOverlay.leavingLeft.chapterTitle}
                          </h3>
                          <p className="text-sm text-[#475569] dark:text-[#94A3B8]">
                            {turnOverlay.leavingLeft.introRoman}
                          </p>
                        </div>
                        <div className="absolute inset-y-0 right-0 w-16 bg-gradient-to-l from-black/20 to-transparent" />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Desktop Right Page-Turn Arrow */}
          <button
            type="button"
            onClick={handleNext}
            disabled={!canGoNext}
            aria-label="Next page"
            className="hidden xl:flex items-center justify-center w-11 shrink-0 rounded-xl border border-[#CBD5E1] dark:border-[#1E293B] bg-[#FFFCF5]/85 dark:bg-[#151923]/85 text-[#0F172A] dark:text-[#F8FAFC] hover:bg-white dark:hover:bg-[#1E293B] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </main>

      {/* Bottom Sticky Page Flip & Scrubber Bar (Compact <= 54px) */}
      <footer className="fixed bottom-0 inset-x-0 z-30 h-[52px] border-t border-[#CBD5E1] dark:border-[#1E293B] bg-[#FFFCF5]/95 dark:bg-[#0F172A]/95 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto h-full px-2.5 sm:px-8 flex items-center justify-between gap-2 sm:gap-3">
          <button
            type="button"
            onClick={handlePrev}
            disabled={!canGoPrev}
            className="inline-flex items-center gap-1 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-xs font-semibold disabled:opacity-35 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Pichhla Page</span>
            <span className="sm:hidden">Pichhla</span>
          </button>

          <div className="flex-1 min-w-[90px] max-w-md flex items-center gap-2 sm:gap-3">
            <input
              type="range"
              min={1}
              max={TOTAL_BOOK_PAGES}
              value={currentPage}
              onChange={(e) => goToPage(Number(e.target.value))}
              aria-label="Jump to page number"
              className="w-full min-w-[56px] accent-[#1E40AF] cursor-pointer"
            />
            <span className="font-formula text-[11px] sm:text-xs text-[#475569] dark:text-[#94A3B8] tabular-nums whitespace-nowrap shrink-0">
              {useTwoPageSpread && rightPage
                ? `${leftPage.pageNumber}-${rightPage.pageNumber} / ${TOTAL_BOOK_PAGES}`
                : `${currentPage}/${TOTAL_BOOK_PAGES}`}
            </span>
          </div>

          <button
            type="button"
            onClick={handleNext}
            disabled={!canGoNext}
            className="inline-flex items-center gap-1 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#1E40AF] hover:bg-[#1E3A8A] text-white text-xs font-semibold disabled:opacity-35 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="hidden sm:inline">Agla Page</span>
            <span className="sm:hidden">Agla</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </footer>

      {/* Tap-Any-Word Meaning & Silent Letter Popover */}
      <WordInspectorBar
        word={inspectedWord}
        speechRate={speechRate}
        savedWords={savedWords}
        onToggleSaveWord={toggleSaveWord}
        onClose={() => setInspectedWord(null)}
      />

      {/* Slide-over Fehrist / Table of Contents & Search */}
      <ChapterIndexDrawer
        isOpen={indexOpen}
        currentPage={currentPage}
        bookmarks={bookmarks}
        onSelectPage={(p) => goToPage(p)}
        onClose={() => setIndexOpen(false)}
      />

      {/* Android APK & GitHub Token APK Builder Modal */}
      <ApkInstallModal
        isOpen={apkModalOpen}
        onClose={() => setApkModalOpen(false)}
      />

      {/* Real Human Voice Selector Modal */}
      <VoiceSettingsModal
        isOpen={voiceModalOpen}
        speechRate={speechRate}
        onSelectRate={setSpeechRate}
        onVoiceUpdated={(nextVoice, nextMode) => {
          setVoiceId(nextVoice);
          setSpeechMode(nextMode);
        }}
        onClose={() => setVoiceModalOpen(false)}
      />

      {/* Instant Roman Urdu -> Spoken English Pocket Tutor */}
      <PocketTutorModal
        isOpen={tutorModalOpen}
        highlightSilent={highlightSilent}
        speechRate={speechRate}
        savedWords={savedWords}
        onInspectWord={setInspectedWord}
        onToggleSaveWord={toggleSaveWord}
        onPracticeSuccess={markSentencePracticed}
        onClose={() => setTutorModalOpen(false)}
      />

      {/* Unified SpeakUp Power Hub Modal (25+ Smart Features Inside One Master Button) */}
      <SpeakUpHubModal
        isOpen={hubOpen}
        onClose={() => setHubOpen(false)}
        speechRate={speechRate}
        savedWordsCount={savedWords.length}
        practicedCount={practicedSentences.length}
        completedDaysCount={completedStudyDays.length}
        onPracticeSuccess={markSentencePracticed}
        initialCategory={hubInitialCat}
        onOpenFriendCall={() => {
          setHubOpen(false);
          setFriendCallOpen(true);
        }}
      />

      {/* Live AI Best Friend Voice Call + Mistake Correction Modal */}
      <LiveFriendCallModal
        isOpen={friendCallOpen}
        speechRate={speechRate}
        onPracticeSuccess={markSentencePracticed}
        onClose={() => setFriendCallOpen(false)}
      />

      {/* Floating Now-Speaking Bar + Offline Status Toast */}
      <SpeakingStatusBar />
      <OfflineStatusBanner />
    </div>
  );
}
