'use client';

import Link from 'next/link';
import {usePathname, useRouter} from 'next/navigation';
import {createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import type {CSSProperties, ReactNode} from 'react';
import styles from './scene-navigation.module.css';

type SceneOpening = {
  href: string;
  source: string;
  origin: string;
  startedAt: number;
  submitted: boolean;
  animate: boolean;
  coverDuration: number;
  revealDuration: number;
};

const pressDuration = 90;
const reducedMotion = '(prefers-reduced-motion: reduce)';
const SceneNavigationContext = createContext<{
  source?: string;
  homeReturn: 'waiting' | 'instant' | null;
  begin: (href: string, source: string) => boolean;
  clear: () => void;
} | null>(null);

export function SceneNavigation({children}: {children: ReactNode}) {
  const pathname = usePathname();
  const router = useRouter();
  const inFlight = useRef<SceneOpening | null>(null);
  const [opening, setOpening] = useState<SceneOpening | null>(null);
  const [lateHomeOrigin, setLateHomeOrigin] = useState<string | null>(null);

  const clear = useCallback(() => {
    inFlight.current = null;
    setOpening(null);
    setLateHomeOrigin(null);
  }, []);

  const expire = useCallback((request: SceneOpening) => {
    if (inFlight.current !== request) return;
    clear();
    if (request.href === '/' && request.submitted) setLateHomeOrigin(request.origin);
  }, [clear]);

  const submit = useCallback((request: SceneOpening) => {
    if (inFlight.current !== request || request.submitted) return;
    request.submitted = true;
    try {
      router.push(request.href, {scroll: request.href !== '/'});
    } catch {
      clear();
    }
  }, [clear, router]);

  const begin = useCallback((href: string, source: string) => {
    if (inFlight.current) return true;
    if (href === '/' && window.location.pathname === '/') {
      if (window.location.hash) window.history.replaceState(window.history.state, '', `/${window.location.search}`);
      const behavior = window.matchMedia(reducedMotion).matches ? 'instant' : 'smooth';
      window.scrollTo({top: 0, left: 0, behavior});
      return true;
    }

    const animate = !window.matchMedia(reducedMotion).matches;
    setLateHomeOrigin(null);
    if (!animate && href !== '/') return false;

    const compact = window.matchMedia('(max-width: 700px), (pointer: coarse)').matches;
    const next = {
      href,
      source,
      origin: window.location.pathname,
      startedAt: performance.now(),
      submitted: false,
      animate,
      coverDuration: compact ? 250 : 300,
      revealDuration: compact ? 190 : 230,
    };
    inFlight.current = next;
    setOpening(next);
    if (!animate) {
      submit(next);
      return true;
    }
    try {
      router.prefetch(href);
    } catch {
      // The covered navigation can still load the route without a prefetch.
    }
    return true;
  }, [router, submit]);

  const homeReturn = opening?.href === '/' ? (opening.animate ? 'waiting' : 'instant') : lateHomeOrigin && pathname === '/' ? 'instant' : null;
  useLayoutEffect(() => {
    if (homeReturn && pathname === '/') window.scrollTo({top: 0, left: 0, behavior: 'instant'});
  }, [pathname, homeReturn]);

  useEffect(() => {
    if (!opening || opening.animate) return;
    const pending = !pathname || pathname === opening.origin;
    const delay = pending ? Math.max(0, 6000 - (performance.now() - opening.startedAt)) : 0;
    const timer = window.setTimeout(() => { if (pending) expire(opening); else clear(); }, delay);
    return () => window.clearTimeout(timer);
  }, [clear, expire, opening, pathname]);

  useEffect(() => {
    if (!lateHomeOrigin || !pathname || pathname === lateHomeOrigin) return;
    const timer = window.setTimeout(() => setLateHomeOrigin(null), 0);
    return () => window.clearTimeout(timer);
  }, [lateHomeOrigin, pathname]);

  useEffect(() => {
    const preference = window.matchMedia(reducedMotion);
    const onPreferenceChange = (event: MediaQueryListEvent) => {
      const request = inFlight.current;
      if (!event.matches || !request?.animate) return;
      if (request.href === '/') {
        const next = {...request, animate: false};
        inFlight.current = next;
        setOpening(next);
        submit(next);
      } else {
        submit(request);
        clear();
      }
    };
    window.addEventListener('popstate', clear);
    window.addEventListener('pagehide', clear);
    preference.addEventListener('change', onPreferenceChange);
    return () => {
      window.removeEventListener('popstate', clear);
      window.removeEventListener('pagehide', clear);
      preference.removeEventListener('change', onPreferenceChange);
    };
  }, [clear, submit]);

  return (
    <SceneNavigationContext.Provider value={{source: opening?.animate ? opening.source : undefined, homeReturn, begin, clear}}>
      {children}
      {opening?.animate && <SceneWave key={`${opening.source}:${opening.startedAt}`} opening={opening} pathname={pathname} submit={submit} clear={clear} expire={expire} />}
    </SceneNavigationContext.Provider>
  );
}

function SceneWave({opening, pathname, submit, clear, expire}: {
  opening: SceneOpening;
  pathname: string | null;
  submit: (opening: SceneOpening) => void;
  clear: () => void;
  expire: (opening: SceneOpening) => void;
}) {
  const [coverage, setCoverage] = useState<'rising' | 'covered' | 'forced'>('rising');
  const [waiting, setWaiting] = useState(false);
  const revealing = pathname === opening.href && coverage !== 'rising';

  useEffect(() => {
    if (coverage !== 'rising') {
      if (!pathname || pathname === opening.origin) submit(opening);
      return;
    }

    // Fully cover the viewport before submitting if the animation event is skipped.
    const fallback = window.setTimeout(() => setCoverage('forced'), pressDuration + opening.coverDuration + 160);
    return () => window.clearTimeout(fallback);
  }, [coverage, opening, pathname, submit]);

  useEffect(() => {
    const elapsed = performance.now() - opening.startedAt;
    if (pathname === opening.href) {
      if (!revealing) return;
      const finish = window.setTimeout(clear, opening.revealDuration + 160);
      return () => window.clearTimeout(finish);
    }
    if (pathname && pathname !== opening.origin) {
      const cancel = window.setTimeout(clear, 0);
      return () => window.clearTimeout(cancel);
    }

    const status = window.setTimeout(() => setWaiting(true), Math.max(0, 650 - elapsed));
    const timeout = window.setTimeout(() => expire(opening), Math.max(0, 6000 - elapsed));
    return () => {
      window.clearTimeout(status);
      window.clearTimeout(timeout);
    };
  }, [clear, expire, opening, pathname, revealing]);

  const timing = {
    '--scene-press': `${pressDuration}ms`,
    '--scene-cover': `${opening.coverDuration}ms`,
    '--scene-reveal': `${opening.revealDuration}ms`,
  } as CSSProperties;

  return <div className={styles.overlay} data-revealing={revealing} style={timing}>
    <div className={styles.wave} aria-hidden="true" data-coverage={coverage} onAnimationEnd={() => {
      if (revealing) clear();
      else setCoverage('covered');
    }} />
    <p className={styles.status} role="status">{waiting && coverage !== 'rising' && !revealing ? (opening.href === '/' ? '正在返回首页' : '正在打开场景') : ''}</p>
  </div>;
}

export function SceneLink({href, className, children, 'aria-label': label, onActivate}: {
  href: string;
  className: string;
  children: ReactNode;
  'aria-label'?: string;
  onActivate?: () => void;
}) {
  const navigation = useContext(SceneNavigationContext);
  const source = useId();

  return <Link
    href={href}
    aria-label={label}
    className={`${className} ${styles.link}`}
    data-scene-pressed={navigation?.source === source ? 'true' : undefined}
    onNavigate={event => {
      onActivate?.();
      if (navigation?.begin(href, source)) event.preventDefault();
    }}
  >{children}</Link>;
}

export function useHomeReturn() {
  return useContext(SceneNavigationContext)?.homeReturn ?? null;
}

export function useClearSceneNavigationOnError() {
  const clear = useContext(SceneNavigationContext)?.clear;
  useEffect(() => { clear?.(); }, [clear]);
}
