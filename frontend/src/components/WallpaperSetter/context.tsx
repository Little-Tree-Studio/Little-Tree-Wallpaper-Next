import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { WallpaperSourceInput } from '@/api/backend';
import WallpaperSetterModal from './WallpaperSetterModal';

export interface WallpaperSetRequest extends WallpaperSourceInput {
  title?: string;
  preview_url?: string;
}

export interface WallpaperSetOutcome {
  applied: boolean;
  path?: string;
}

interface WallpaperSession {
  request: WallpaperSetRequest;
  resolve: (outcome: WallpaperSetOutcome) => void;
}

interface WallpaperSetterContextValue {
  openSetWallpaper: (request: WallpaperSetRequest) => Promise<WallpaperSetOutcome>;
}

const WallpaperSetterContext = createContext<WallpaperSetterContextValue | null>(null);

export function useSetWallpaper(): WallpaperSetterContextValue {
  const value = useContext(WallpaperSetterContext);
  if (!value) throw new Error('useSetWallpaper must be used within WallpaperSetterProvider');
  return value;
}

/** App-wide owner of the "set wallpaper" dialog. */
export function WallpaperSetterProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<WallpaperSession | null>(null);
  const sessionRef = useRef<WallpaperSession | null>(null);

  const openSetWallpaper = useCallback((request: WallpaperSetRequest) => new Promise<WallpaperSetOutcome>((resolve) => {
    sessionRef.current?.resolve({ applied: false });
    const next = { request, resolve };
    sessionRef.current = next;
    setSession(next);
  }), []);

  const finish = useCallback((outcome: WallpaperSetOutcome) => {
    const current = sessionRef.current;
    sessionRef.current = null;
    setSession(null);
    current?.resolve(outcome);
  }, []);

  const value = useMemo(() => ({ openSetWallpaper }), [openSetWallpaper]);

  return (
    <WallpaperSetterContext.Provider value={value}>
      {children}
      <WallpaperSetterModal request={session?.request ?? null} onFinish={finish} />
    </WallpaperSetterContext.Provider>
  );
}
