import { useCallback, useEffect, useRef, useState } from 'react';
import { Route, Router, Switch } from 'wouter';
import Layout from '@/components/Layout';
import Home from '@/pages/Home';
import Resource from '@/pages/Resource';
import CnuWorkDetail from '@/pages/CnuWorkDetail';
import PixivelWorkDetail from '@/pages/PixivelWorkDetail';
import WallpaperSourceManagement from '@/pages/WallpaperSourceManagement';
import Generate from '@/pages/Generate';
import Create from '@/pages/Create';
import Search from '@/pages/Search';
import Sniff from '@/pages/Sniff';
import Favorite from '@/pages/Favorite';
import Tags from '@/pages/Tags';
import Store from '@/pages/Store';
import Settings from '@/pages/Settings';
import Help from '@/pages/Help';
import History from '@/pages/History';
import Tools from '@/pages/Tools';
import ColorPalette from '@/pages/ColorPalette';
import ZhongguoseColors from '@/pages/ZhongguoseColors';
import ImageEditor from '@/pages/ImageEditor';
import DynamicWallpaper from '@/pages/DynamicWallpaper';
import DynamicWidgetEditor from '@/pages/DynamicWidgetEditor';
import DynamicWallpaperRuntime from '@/pages/DynamicWallpaperRuntime';
import Automation from '@/pages/Automation';
import { ImageViewerProvider, ImageViewer } from '@/components/ImageViewer';
import { WallpaperSetterProvider } from '@/components/WallpaperSetter';
import { ThemeProvider } from '@/components/ThemeProvider';
import BetaWarningModal from '@/components/BetaWarningModal';
import BetaWatermark from '@/components/BetaWatermark';
import ConflictWarningModal from '@/components/ConflictWarningModal';
import {
  getBuildInfo,
  getSettings,
  getWallpaperConflicts,
  type WallpaperConflictStatus,
} from '@/api/backend';
import { Toast } from '@heroui/react';
import { logError } from '@/lib/log';
import { AnnouncementProvider } from '@/components/Announcements';
import { PluginProvider } from '@/plugins/context';
import PluginPage from '@/plugins/PluginPage';
import PluginGlobalUI from '@/plugins/PluginGlobalUI';
import StaticWallpaperGuardProvider from '@/components/StaticWallpaperGuardProvider';
import TextContextMenu from '@/components/TextContextMenu';
import WindowTitleBar from '@/components/WindowTitleBar';
import ForcedUpdateBanner from '@/components/ForcedUpdateBanner';
import FirstRunSetup from '@/components/FirstRunSetup';
import DebugPanel from '@/pages/DebugPanel';
import PluginDetail from '@/pages/PluginDetail';
import { useHashRouterLocation, useNavigate, usePathname } from '@/lib/router';

/** Re-check interval for the competing-wallpaper-app indicator. */
const CONFLICT_RECHECK_MS = 30_000;

function AppContent() {
  const pathname = usePathname();
  const navigate = useNavigate();
  const currentPathRef = useRef(pathname);
  const startupRedirectHandled = useRef(false);
  const isWallpaperRuntime = pathname === '/dynamic/runtime';
  const hideWatermark = new URLSearchParams(window.location.search).get('no_watermark') === '1';
  const windowTitle = pathname === '/dynamic/editor'
    ? '小组件编辑器'
    : pathname === '/image-editor' ? '图片编辑' : '小树壁纸 Next';
  const [betaVersion, setBetaVersion] = useState<string | null>(null);
  const [conflictStatus, setConflictStatus] = useState<WallpaperConflictStatus | null>(null);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);

  const refreshConflicts = useCallback(async (openOnDetect: boolean) => {
    try {
      const status = await getWallpaperConflicts();
      setConflictStatus(status);
      if (!status.detected) {
        setConflictModalOpen(false);
      } else if (openOnDetect) {
        setConflictModalOpen(true);
      }
    } catch (e) {
      logError('getWallpaperConflicts failed', e);
    }
  }, []);

  // 启动时检测同类壁纸软件（Wallpaper Engine 等），之后周期性刷新右上角提示状态。
  useEffect(() => {
    if (isWallpaperRuntime) return undefined;
    void refreshConflicts(true);
    const timer = window.setInterval(() => void refreshConflicts(false), CONFLICT_RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [isWallpaperRuntime, refreshConflicts]);

  useEffect(() => {
    currentPathRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (startupRedirectHandled.current || isWallpaperRuntime || pathname !== '/') return;
    startupRedirectHandled.current = true;
    getSettings()
      .then((settings) => {
        const startupPage = settings.startup?.page;
        if (currentPathRef.current !== '/' || !startupPage || startupPage === '/') return;
        if (startupPage.startsWith('/')) navigate(startupPage);
      })
      .catch(() => undefined);
  }, [isWallpaperRuntime, navigate, pathname]);

  useEffect(() => {
    let cancelled = false;
    if (isWallpaperRuntime) {
      setBetaVersion(null);
      return undefined;
    }
    (async () => {
      try {
        const info = await getBuildInfo();
        if (cancelled) return;
        if (info.build_type === 'beta') {
          setBetaVersion(info.version);
        }
      } catch (e) {
        logError('getBuildInfo failed', e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isWallpaperRuntime]);

  if (isWallpaperRuntime) {
    return (
      <PluginProvider>
        <Route path="/dynamic/runtime" component={DynamicWallpaperRuntime} />
      </PluginProvider>
    );
  }

  return (
    <ThemeProvider>
      <FirstRunSetup>
        <div className="relative z-10 flex h-screen w-screen min-h-0 flex-col overflow-hidden">
          <WindowTitleBar
            title={windowTitle}
            conflictDetected={Boolean(conflictStatus?.detected)}
            onConflictClick={() => setConflictModalOpen(true)}
          />
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1">
              <StaticWallpaperGuardProvider>
                <PluginProvider>
                  <WallpaperSetterProvider>
                    <ImageViewerProvider>
                      <AnnouncementProvider>
                      <Layout hideWatermark={hideWatermark}>
                        <ForcedUpdateBanner />
                        <Switch>
                        <Route path="/" component={Home} />
                        <Route path="/resource" component={Resource} />
                        <Route path="/resource/cnu/:workId" component={CnuWorkDetail} />
                        <Route path="/resource/pixivel/:workId" component={PixivelWorkDetail} />
                        <Route path="/resource/source-management" component={WallpaperSourceManagement} />
                        <Route path="/generate" component={Generate} />
                        <Route path="/create" component={Create} />
                        <Route path="/dynamic" component={DynamicWallpaper} />
                        <Route path="/dynamic/editor" component={DynamicWidgetEditor} />
                        <Route path="/dynamic/runtime" component={DynamicWallpaperRuntime} />
                        <Route path="/automation" component={Automation} />
                        <Route path="/search" component={Search} />
                        <Route path="/sniff" component={Sniff} />
                        <Route path="/favorite" component={Favorite} />
                        <Route path="/tags" component={Tags} />
                        <Route path="/store" component={Store} />
                        <Route path="/settings" component={Settings} />
                         <Route path="/settings/:tab" component={Settings} />
                         <Route path="/debug" component={DebugPanel} />
                        <Route path="/help" component={Help} />
                        <Route path="/history" component={History} />
                        <Route path="/tools" component={Tools} />
                        <Route path="/tools/color-palette" component={ColorPalette} />
                        <Route path="/tools/zhongguose" component={ZhongguoseColors} />
                        <Route path="/image-editor" component={ImageEditor} />
                        <Route path="/plugin-info/:pluginId" component={PluginDetail} />
                        <Route component={PluginPage} />
                        </Switch>
                      </Layout>
                      </AnnouncementProvider>
                      <ImageViewer />
                      {betaVersion !== null && (
                        <BetaWarningModal
                          version={betaVersion}
                          onDismiss={() => setBetaVersion(null)}
                        />
                      )}
                      {conflictStatus && (
                        <ConflictWarningModal
                          status={conflictStatus}
                          isOpen={conflictModalOpen}
                          onIgnore={() => setConflictModalOpen(false)}
                          onTerminated={() => void refreshConflicts(false)}
                        />
                      )}
                      {!hideWatermark && <BetaWatermark />}
                      <PluginGlobalUI />
                      <TextContextMenu />
                      <Toast.Provider placement="bottom end" />
                    </ImageViewerProvider>
                  </WallpaperSetterProvider>
                </PluginProvider>
              </StaticWallpaperGuardProvider>
            </div>
          </div>
        </div>
      </FirstRunSetup>
    </ThemeProvider>
  );
}

function App() {
  return <Router hook={useHashRouterLocation}><AppContent /></Router>;
}

export default App;
