import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { LanguageIcon } from '@heroicons/react/24/outline';
import { translateInteractionText } from '../../lib/interactionTranslateApi';
import {
  interactionCanTranslate,
  interactionLooksEnglish,
  interactionLooksHebrew,
  interactionTranslateCacheKey,
  plainInteractionText,
  type InteractionTranslateTarget,
} from '../../lib/interactionLanguage';

type TranslateState = {
  canTranslate: boolean;
  canTranslateToEnglish: boolean;
  canTranslateToHebrew: boolean;
  open: boolean;
  menuOpen: boolean;
  loading: boolean;
  error: string | null;
  translation: string;
  target: InteractionTranslateTarget | null;
  toggleMenu: (event: React.MouseEvent) => void;
  closeMenu: () => void;
  hideTranslation: () => void;
  translateTo: (target: InteractionTranslateTarget) => void;
};

const InteractionTranslateContext = createContext<TranslateState | null>(null);

type ProviderProps = {
  kind: 'email' | 'whatsapp';
  id: string;
  text: string;
  subject?: string | null;
  children: React.ReactNode;
};

function readCachedTranslation(kind: string, id: string, source: string, target: InteractionTranslateTarget): string {
  try {
    return sessionStorage.getItem(interactionTranslateCacheKey(kind, id, source, target)) || '';
  } catch {
    return '';
  }
}

export function InteractionTranslateProvider({ kind, id, text, subject, children }: ProviderProps) {
  const source = useMemo(() => {
    const body = plainInteractionText(text);
    const heading = plainInteractionText(subject);
    return [heading, body].filter(Boolean).join('\n\n');
  }, [subject, text]);
  const canTranslate = interactionCanTranslate(source);
  const canTranslateToEnglish = !interactionLooksEnglish(source);
  const canTranslateToHebrew = !interactionLooksHebrew(source);
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<InteractionTranslateTarget | null>(null);
  const [translation, setTranslation] = useState('');

  const toggleMenu = (event: React.MouseEvent) => {
    event.stopPropagation();
    setMenuOpen((current) => !current);
    setError(null);
  };

  const closeMenu = () => {
    if (loading) return;
    setMenuOpen(false);
  };

  const hideTranslation = () => {
    setOpen(false);
    setMenuOpen(false);
  };

  const translateTo = async (nextTarget: InteractionTranslateTarget) => {
    const cached = readCachedTranslation(kind, id, source, nextTarget);
    if (cached) {
      setTranslation(cached);
      setTarget(nextTarget);
      setOpen(true);
      setMenuOpen(false);
      setError(null);
      return;
    }
    setLoading(true);
    setMenuOpen(false);
    setTarget(nextTarget);
    setError(null);
    try {
      const next = await translateInteractionText(source, nextTarget);
      setTranslation(next);
      setTarget(nextTarget);
      setOpen(true);
      setMenuOpen(false);
      try {
        sessionStorage.setItem(interactionTranslateCacheKey(kind, id, source, nextTarget), next);
      } catch {
        // Ignore storage limits; the translation still shows for this view.
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Translation failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <InteractionTranslateContext.Provider
      value={{
        canTranslate,
        canTranslateToEnglish,
        canTranslateToHebrew,
        open,
        menuOpen,
        loading,
        error,
        translation,
        target,
        toggleMenu,
        closeMenu,
        hideTranslation,
        translateTo: (nextTarget) => {
          void translateTo(nextTarget);
        },
      }}
    >
      {children}
    </InteractionTranslateContext.Provider>
  );
}

const TranslateSideContext = createContext<'left' | 'right'>('left');

function measureTranslateSide(shell: HTMLElement | null): 'left' | 'right' {
  if (!shell || window.innerWidth < 1024) return 'left';
  const card = shell.querySelector('.rounded-2xl.border');
  if (!card) return 'left';
  const cardRect = card.getBoundingClientRect();
  const page = shell.closest('.max-w-5xl')?.parentElement;
  const pageRight = page ? page.getBoundingClientRect().right : window.innerWidth;
  const spaceRight = Math.min(window.innerWidth - 16, pageRight) - cardRect.right;
  return spaceRight >= 132 ? 'right' : 'left';
}

export function InteractionTranslateCardShell({ children }: { children: React.ReactNode }) {
  const state = useContext(InteractionTranslateContext);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [side, setSide] = useState<'left' | 'right'>('left');

  useEffect(() => {
    if (!state?.canTranslate) return;
    const update = () => setSide(measureTranslateSide(shellRef.current));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [state?.canTranslate]);

  return (
    <TranslateSideContext.Provider value={side}>
      <div
        ref={shellRef}
        className={`relative flex-1 min-w-0 ${state?.canTranslate && side === 'left' ? 'max-lg:pl-12' : ''}`}
      >
        {children}
      </div>
    </TranslateSideContext.Provider>
  );
}

export function InteractionTranslateFloatingButton() {
  const state = useContext(InteractionTranslateContext);
  const side = useContext(TranslateSideContext);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!state?.menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) state.closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') state.closeMenu();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [state]);

  if (!state?.canTranslate) return null;

  return (
    <div
      ref={menuRef}
      className={`absolute top-1/2 z-30 -translate-y-1/2 ${
        side === 'right'
          ? 'right-0 translate-x-[calc(100%+0.55rem)]'
          : 'left-0 -translate-x-[calc(100%+0.55rem)] max-lg:translate-x-0'
      }`}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={state.open ? (event) => {
          event.stopPropagation();
          state.hideTranslation();
        } : state.toggleMenu}
        disabled={state.loading}
        title={state.open ? 'Hide' : 'Translate'}
        aria-label={state.open ? 'Hide' : 'Translate'}
        aria-expanded={state.menuOpen}
        className={`inline-flex h-11 items-center gap-2 rounded-full px-3.5 text-sm font-semibold text-white shadow-lg transition hover:-translate-y-0.5 hover:shadow-xl disabled:opacity-70 ${
          state.open || state.menuOpen ? 'bg-indigo-700 hover:bg-indigo-800' : 'bg-indigo-600 hover:bg-indigo-700'
        }`}
      >
        <LanguageIcon className="h-6 w-6" />
        {state.loading ? '…' : state.open ? 'Hide' : 'Translate'}
      </button>
      {state.menuOpen ? (
        <div
          className={`absolute top-[calc(100%+0.45rem)] z-40 min-w-[8.5rem] origin-top overflow-hidden rounded-2xl border border-slate-200/80 bg-white/95 p-1.5 shadow-xl backdrop-blur-md animate-translate-menu-in ${
            side === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <button
            type="button"
            disabled={state.loading || !state.canTranslateToEnglish}
            onClick={() => state.translateTo('en')}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 transition hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40"
          >
            <span>English</span>
            <span className="text-[11px] font-semibold text-slate-400">EN</span>
          </button>
          <button
            type="button"
            disabled={state.loading || !state.canTranslateToHebrew}
            onClick={() => state.translateTo('he')}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 transition hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40"
          >
            <span>עברית</span>
            <span className="text-[11px] font-semibold text-slate-400">HE</span>
          </button>
          {state.error ? <p className="px-3 py-1.5 text-xs text-red-600">{state.error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

export function InteractionTranslatePanel() {
  const state = useContext(InteractionTranslateContext);
  if (!state?.canTranslate) return null;
  if (!state.loading && !state.error && !(state.open && state.translation)) return null;

  const hebrew = state.target === 'he';

  return (
    <div className="mt-3" onClick={(event) => event.stopPropagation()}>
      {state.loading ? (
        <div
          className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-7"
          aria-busy="true"
          aria-live="polite"
        >
          <div className="relative flex h-16 w-16 items-center justify-center">
            <span className="absolute inset-0 rounded-full bg-indigo-500 opacity-25 animate-ping" aria-hidden />
            <span
              className="absolute inset-1.5 rounded-full border-[3px] border-transparent border-t-indigo-600 border-r-indigo-600/40 animate-spin"
              aria-hidden
            />
            <span
              className="absolute inset-3.5 rounded-full border-2 border-transparent border-b-indigo-500/70 animate-spin [animation-direction:reverse] [animation-duration:1.1s]"
              aria-hidden
            />
            <LanguageIcon className="relative h-6 w-6 text-indigo-600" aria-hidden />
          </div>
          <p className="text-sm font-semibold tracking-tight text-slate-700">
            {hebrew ? 'מתרגם…' : 'Translating…'}
          </p>
        </div>
      ) : null}
      {!state.loading && state.open && state.translation ? (
        <div
          className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-700"
          dir={hebrew ? 'rtl' : 'ltr'}
        >
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
            {hebrew ? 'תרגום לעברית' : 'English translation'}
          </div>
          <div className="whitespace-pre-wrap">{state.translation}</div>
        </div>
      ) : null}
      {state.error && !state.menuOpen ? <p className="mt-2 text-xs text-red-600">{state.error}</p> : null}
    </div>
  );
}
