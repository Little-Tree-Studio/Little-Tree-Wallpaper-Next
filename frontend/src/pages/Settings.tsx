import { useState, useEffect, useMemo, useRef } from 'react';
import type { ElementType, ReactNode } from 'react';
import { useParams } from 'wouter';
import { useNavigate } from '@/lib/router';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Card, Button, Switch, Input, Tabs, Separator, ComboBox, ListBox, RadioGroup, Radio, Label,
  Accordion, Link, Table, Modal, TextArea, toast, Autocomplete, SearchField, EmptyState, Tag,
  TagGroup, useFilter, Checkbox, CheckboxGroup, Spinner, Chip, ProgressBar,
} from '@heroui/react';
import type { Key } from '@heroui/react';
import {
  Plus, Trash2, Wand2, ChevronDown, Heart, Package,
  Copyright, FileText, Shield, ExternalLink, Pencil, Upload, Download, RefreshCw,
  CheckCircle2, AlertCircle, CalendarDays,
  Settings2, Image as ImageIcon, Shapes, HardDrive, Globe, Palette, Puzzle, Info,
  AppWindow, Power, MessageSquareQuote, PanelLeft, Frame, Gauge, Camera, History, Layers,
  ShieldAlert, Tags, Store, Sparkles, ShieldCheck, Server, LayoutGrid, ArrowUp, ArrowDown, X,
} from 'lucide-react';
import { checkForUpdates, getSettings, setSetting, getAutostartStatus, setAutostartEnabled, getStorageOverview, openUrl, importCustomSentences, exportCustomSentences, getAppInfo, getBuildInfo, notifyForcedUpdateDetected, getUpdateDownloadStatus, installDownloadedUpdate, startUpdateDownload, getClassifierCatalog, getClassifierStatus, startClassifierInstall, pickClassifierDirectory, listProviderModels } from '@/api/backend';
import type { UpdateCheckResult, UpdateDownloadStatus } from '@/api/backend';
import LoadingImage from '@/components/LoadingImage';
import StorageSettingsPanel from '@/components/StorageSettingsPanel';
import ThemeSettingsPanel from '@/components/ThemeSettingsPanel';
import PluginSettingsPanel from '@/components/PluginSettingsPanel';
import { requestNavigation } from '@/lib/navigationGuard';
import { notifySidebarSettingsChanged, SIDEBAR_NAV_ITEMS } from '@/lib/navigationItems';
import { BUILTIN_HOME_CARDS, resolveHomeCards, type HomePageCardConfig } from '@/lib/homeCards';
import { WALLPAPER_MARKETS, resolveWallpaperMarket } from '@/lib/wallpaperMarkets';
import { usePlugins } from '@/plugins/context';
import type {
  AppSettings,
  AutostartStatus,
  CustomSentence,
  DynamicWallpaperPerformanceAction,
  ImageProviderConfig,
  ImageProviderModel,
  StorageOverview,
} from '@/types';
import {
  fetchImageProviders,
  getImageProviderModels,
  parseProviderFromModelsDev,
  DEFAULT_ENDPOINT,
  IMAGE_QUALITY_OPTIONS,
  IMAGE_SIZE_OPTIONS,
  MAX_IMAGES_PER_BATCH,
  POLLINATIONS_PROVIDER_ID,
} from '@/api/generate';
import type { ModelsDevProvider } from '@/api/generate';

function getNestedValue(source: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((current, part) => (
    current && typeof current === 'object' ? (current as Record<string, unknown>)[part] : undefined
  ), source);
}

function setNestedValue(source: AppSettings, key: string, value: unknown): AppSettings {
  const parts = key.split('.');
  const next = { ...source } as unknown as Record<string, unknown>;
  let current = next;
  for (const part of parts.slice(0, -1)) {
    const child = current[part];
    current[part] = child && typeof child === 'object' ? { ...(child as Record<string, unknown>) } : {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
  return next as unknown as AppSettings;
}

export default function Settings() {
  const { tab } = useParams<{ tab?: string }>();
  const [settings, setLocalSettings] = useState<AppSettings | null>(null);
  const [activeTab, setActiveTab] = useState(tab || 'general');
  const [storageOverview, setStorageOverview] = useState<StorageOverview | null | undefined>(undefined);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [autostartStatus, setAutostartStatus] = useState<AutostartStatus | null>(null);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const settingsRequestId = useRef(0);
  const settingsController = useRef<AbortController | null>(null);
  const [nsfwDialogOpen, setNsfwDialogOpen] = useState(false);
  const [nsfwConfirmAdult, setNsfwConfirmAdult] = useState(false);
  const [nsfwConfirmLegal, setNsfwConfirmLegal] = useState(false);
  const [quickEditorEnabled, setQuickEditorEnabled] = useState(() => localStorage.getItem('ltw:create:quick-editor-enabled') !== 'false');
  const nsfwConfirmValue = useMemo(
    () => [
      ...(nsfwConfirmAdult ? ['adult'] : []),
      ...(nsfwConfirmLegal ? ['legal'] : []),
    ],
    [nsfwConfirmAdult, nsfwConfirmLegal]
  );
  const handleNsfwConfirmChange = (values: string[]) => {
    setNsfwConfirmAdult(values.includes('adult'));
    setNsfwConfirmLegal(values.includes('legal'));
  };

  const loadSettings = () => {
    const requestId = ++settingsRequestId.current;
    settingsController.current?.abort();
    const controller = new AbortController();
    settingsController.current = controller;
    setSettingsLoading(true);
    setSettingsError(null);
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    Promise.all([getSettings(controller.signal), getAutostartStatus(controller.signal)])
      .then(([s, status]) => {
        if (requestId === settingsRequestId.current) {
          setLocalSettings(s as AppSettings);
          setAutostartStatus(status);
        }
      })
      .catch((error: unknown) => {
        if (requestId !== settingsRequestId.current) return;
        setSettingsError(
          error instanceof DOMException && error.name === 'AbortError'
            ? '连接后端超时，请重试。'
            : error instanceof Error ? error.message : '后端未响应',
        );
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (requestId === settingsRequestId.current) setSettingsLoading(false);
        if (settingsController.current === controller) settingsController.current = null;
      });
  };

  useEffect(() => {
    loadSettings();
    getStorageOverview().then((s) => setStorageOverview(s)).catch(() => setStorageOverview(null));
    return () => {
      settingsRequestId.current += 1;
      settingsController.current?.abort();
      settingsController.current = null;
    };
  }, []);

  const update = (key: string, value: unknown) => {
    if (!settings) return;
    const previousValue = getNestedValue(settings, key);
    setLocalSettings((currentSettings) => currentSettings ? setNestedValue(currentSettings, key, value) : currentSettings);
    if (key === 'ui.sidebar.hidden' && Array.isArray(value)) {
      notifySidebarSettingsChanged(value.filter((item): item is string => typeof item === 'string'));
    }
    void setSetting(key, value).catch((error: unknown) => {
      setLocalSettings((currentSettings) => {
        if (!currentSettings || !Object.is(getNestedValue(currentSettings, key), value)) return currentSettings;
        const restored = setNestedValue(currentSettings, key, previousValue);
        if (key === 'ui.sidebar.hidden' && Array.isArray(previousValue)) {
          notifySidebarSettingsChanged(previousValue.filter((item): item is string => typeof item === 'string'));
        }
        return restored;
      });
      toast.danger('设置保存失败', {
        description: error instanceof Error ? error.message : '请稍后重试',
        timeout: 0,
      });
    });
  };

  const updateAutostart = async (enabled: boolean) => {
    if (autostartBusy) return;
    setAutostartBusy(true);
    try {
      const status = await setAutostartEnabled(enabled);
      setAutostartStatus(status);
      setLocalSettings((currentSettings) => currentSettings
        ? setNestedValue(currentSettings, 'startup.auto_start', enabled)
        : currentSettings);
      toast.success(enabled ? '已启用开机自启动' : '已关闭开机自启动');
    } catch (error: unknown) {
      toast.danger(enabled ? '无法启用开机自启动' : '无法关闭开机自启动', {
        description: error instanceof Error ? error.message : '请检查系统权限后重试',
        timeout: 0,
      });
    } finally {
      setAutostartBusy(false);
    }
  };

  if (settingsLoading && !settings) return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-2xl font-bold">设置</h1>
      <Card className="flex flex-col items-center justify-center gap-3 py-20">
        <Spinner size="sm" />
        <p className="text-muted">正在加载设置...</p>
      </Card>
    </div>
  );

  if (!settings) return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-2xl font-bold">设置</h1>
      <Card className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <p className="text-danger">设置加载失败</p>
        <p className="max-w-md text-sm text-muted">{settingsError || '后端未响应，请稍后重试。'}</p>
        <Button size="sm" variant="secondary" onPress={loadSettings}>
          <RefreshCw size={14} /> 重试
        </Button>
      </Card>
    </div>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-2xl font-bold">设置</h1>

      <Tabs
        selectedKey={activeTab}
        onSelectionChange={(key) => {
          const nextTab = String(key);
          if (nextTab === activeTab) return;
          requestNavigation(`settings:${nextTab}`, () => setActiveTab(nextTab));
        }}
      >
        <Tabs.ListContainer>
          <Tabs.List aria-label="设置分类">
            <Tabs.Tab id="general"><Settings2 size={14} className="shrink-0" /><span className="whitespace-nowrap">通用</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="home"><LayoutGrid size={14} className="shrink-0" /><span className="whitespace-nowrap">主页</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="wallpaper"><ImageIcon size={14} className="shrink-0" /><span className="whitespace-nowrap">壁纸</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="content"><Shapes size={14} className="shrink-0" /><span className="whitespace-nowrap">内容</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="storage"><HardDrive size={14} className="shrink-0" /><span className="whitespace-nowrap">存储</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="generate"><Wand2 size={14} className="shrink-0" /><span className="whitespace-nowrap">生成</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="sniff"><Globe size={14} className="shrink-0" /><span className="whitespace-nowrap">嗅探</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="appearance"><Palette size={14} className="shrink-0" /><span className="whitespace-nowrap">外观</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="plugins"><Puzzle size={14} className="shrink-0" /><span className="whitespace-nowrap">插件</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="updates"><RefreshCw size={14} className="shrink-0" /><span className="whitespace-nowrap">更新</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="about"><Info size={14} className="shrink-0" /><span className="whitespace-nowrap">关于</span><Tabs.Indicator /></Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>

        <Tabs.Panel id="general">
          <div className="space-y-4">
            <PanelHeader title="通用" description="窗口、托盘、开机启动与壁纸制作等基础行为" />
            <Card className="space-y-4 p-4">
              <Section title="窗口与托盘" icon={AppWindow} description="控制主窗口的关闭行为与系统托盘。">
                <Row label="关闭主窗口时隐藏到托盘" description="点击关闭按钮时仅隐藏窗口，应用继续在后台运行。">
                  <Switch aria-label="关闭主窗口时隐藏到托盘" isSelected={settings.ui.hide_on_close} onChange={(v) => update('ui.hide_on_close', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <Row label="启用系统托盘" description="在任务栏通知区域显示托盘图标，重启程序后生效。">
                  <Switch aria-label="启用系统托盘" isSelected={settings.ui.minimize_to_tray} onChange={(v) => update('ui.minimize_to_tray', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <Row label="关闭时释放主界面内存" description="释放后自动化和动态壁纸继续运行，从托盘打开时会重新创建界面。">
                  <Switch aria-label="关闭时释放主界面内存" isSelected={settings.ui.release_webview_on_close} onChange={(v) => update('ui.release_webview_on_close', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
              </Section>
              <Separator />
              <Section title="开机与后台" icon={Power} description="登录系统时的启动行为。">
                <Row label="开机自启动" description="当前用户登录后自动运行本应用。">
                  <Switch
                    aria-label="开机自启动"
                    isSelected={autostartStatus?.enabled ?? false}
                    isDisabled={!autostartStatus?.supported || autostartBusy}
                    onChange={(enabled) => void updateAutostart(enabled)}
                  ><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <Row label="自启动时隐藏主界面" description="需要系统托盘可用；如果托盘未启用或启动失败，主界面会自动显示。">
                  <Switch aria-label="自启动时隐藏主界面" isSelected={settings.startup.hide_on_launch} onChange={(v) => update('startup.hide_on_launch', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  {autostartStatus?.platform && <Chip size="sm" variant="soft">{autostartStatus.platform}</Chip>}
                  {autostartStatus?.mechanism && <span>通过 {autostartStatus.mechanism} 注册，仅对当前用户生效。</span>}
                </div>
                {autostartStatus?.reason && <p className="text-xs text-warning">{autostartStatus.reason}</p>}
              </Section>
              <Separator />
              <SidebarSettingsPanel settings={settings} onUpdate={update} />
              <Separator />
              <Section title="壁纸制作" icon={Frame} description="制作页的默认编辑行为与导出选项。">
                <Row label="点击组件时显示快捷编辑面板" description="在画布中选中组件时，自动弹出常用属性面板。">
                  <Switch aria-label="点击组件时显示快捷编辑面板" isSelected={quickEditorEnabled} onChange={(enabled) => { setQuickEditorEnabled(enabled); localStorage.setItem('ltw:create:quick-editor-enabled', String(enabled)); window.dispatchEvent(new CustomEvent('ltw:quick-editor-setting', { detail: enabled })); }}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <Row label="默认显示辅助网格" description="新建画布时显示对齐网格，便于定位组件。">
                  <Switch aria-label="默认显示辅助网格" isSelected={settings.create.show_grid} onChange={(v) => update('create.show_grid', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <Row label="默认启用智能吸附" description="拖动组件时自动吸附到边缘和参考线。">
                  <Switch aria-label="默认启用智能吸附" isSelected={settings.create.snap_to_guides} onChange={(v) => update('create.snap_to_guides', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <Row label="默认导出格式" description="保存壁纸时使用的文件格式。">
                  <ComboBox aria-label="默认导出格式" className="w-full sm:w-40" selectedKey={settings.create.export_format} onSelectionChange={(key) => update('create.export_format', String(key))}>
                    <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
                    <ComboBox.Popover><ListBox>
                      <ListBox.Item id="png" textValue="PNG">PNG</ListBox.Item>
                      <ListBox.Item id="jpeg" textValue="JPEG">JPEG</ListBox.Item>
                    </ListBox></ComboBox.Popover>
                  </ComboBox>
                </Row>
                {settings.create.export_format === 'jpeg' && (
                  <Row label="JPEG 默认质量" description="40-100，数值越高画质越好、文件越大。">
                    <Input aria-label="JPEG 默认质量" type="number" min={40} max={100} className="w-full sm:w-28" value={String(settings.create.jpeg_quality)} onChange={(event) => update('create.jpeg_quality', Math.max(40, Math.min(100, Number(event.target.value) || 40)))} />
                  </Row>
                )}
              </Section>
            </Card>
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="home">
          <div className="space-y-4">
            <PanelHeader title="主页" description="首页展示的卡片与一句话语句" />
            <Card className="space-y-4 p-4">
              <HomePageCardsPanel settings={settings} onUpdate={update} />
            </Card>
            <Card className="space-y-4 p-4">
              <HomePagePanel settings={settings} onUpdate={update} onReload={async () => {
                const s = await getSettings();
                setLocalSettings(s as AppSettings);
              }} />
            </Card>
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="wallpaper">
          <div className="space-y-4">
            <PanelHeader title="壁纸" description="动态壁纸性能、历史记录、在线壁纸地区与壁纸源组织方式" />
            <Card className="space-y-4 p-4">
              <Section title="动态壁纸性能" icon={Gauge} description="检测到以下系统状态时，自动调整动态壁纸的运行方式。">
                <PerformanceActionRow label="其他应用程序成为焦点时" value={settings.wallpaper.dynamic.performance.other_application_focused} onChange={(value) => update('wallpaper.dynamic.performance.other_application_focused', value)} />
                <PerformanceActionRow label="其他应用程序最大化时" value={settings.wallpaper.dynamic.performance.other_application_maximized} onChange={(value) => update('wallpaper.dynamic.performance.other_application_maximized', value)} />
                <PerformanceActionRow label="其他应用程序全屏时" value={settings.wallpaper.dynamic.performance.other_application_fullscreen} onChange={(value) => update('wallpaper.dynamic.performance.other_application_fullscreen', value)} />
                <PerformanceActionRow label="其他应用程序播放音频时" value={settings.wallpaper.dynamic.performance.other_application_audio} onChange={(value) => update('wallpaper.dynamic.performance.other_application_audio', value)} />
                <PerformanceActionRow label="笔记本电脑使用电池时" value={settings.wallpaper.dynamic.performance.on_battery} onChange={(value) => update('wallpaper.dynamic.performance.on_battery', value)} />
                <p className="text-xs text-muted">多个条件同时满足时，优先级为停止、暂停、静音、保持运行。停止会释放动态壁纸资源，条件解除后自动重新创建。</p>
              </Section>
              <Separator />
              <Section title="退出后保留画面" icon={Camera} description="程序退出后，桌面上仍能看到最近一次的壁纸画面。">
                <Row label="同步动态壁纸截图" description="开启后每 5 分钟将当前动态壁纸画面设为 Windows 静态壁纸；图片轮播每次切换后也会立即同步。">
                  <Switch
                    aria-label="同步动态壁纸截图"
                    isSelected={settings.wallpaper.dynamic.static_snapshot.enabled}
                    onChange={(enabled) => update('wallpaper.dynamic.static_snapshot.enabled', enabled)}
                  ><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
              </Section>
              <Separator />
              <Section title="历史记录" icon={History} description="记录壁纸的更换历史，便于回溯和恢复。">
                <Row label="记录模式" description="自动记录会定期读取系统当前壁纸，应用内外的更换都会写入；手动记录仅保存应用内设置和首页的「记录」操作。">
                  <ComboBox aria-label="壁纸历史记录模式" className="w-full sm:w-40" selectedKey={settings.wallpaper.history.record_mode ?? 'manual'} onSelectionChange={(key) => update('wallpaper.history.record_mode', String(key))}>
                    <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
                    <ComboBox.Popover><ListBox>
                      <ListBox.Item id="auto" textValue="自动记录">自动记录</ListBox.Item>
                      <ListBox.Item id="manual" textValue="手动记录">手动记录</ListBox.Item>
                    </ListBox></ComboBox.Popover>
                  </ComboBox>
                </Row>
                <Row label="保存副本到数据目录" description="记录历史时把壁纸文件复制到应用数据目录，原文件被移动或删除后仍可预览和恢复；历史页面的显示、下载、复制等操作均使用该副本。">
                  <Switch aria-label="保存历史壁纸副本" isSelected={settings.wallpaper.history_save_copy ?? false} onChange={(v) => update('wallpaper.history_save_copy', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                {(settings.wallpaper.history.record_mode ?? 'manual') === 'auto' && (
                  <>
                    <Row label="检测间隔 (秒)" description="每隔多久读取一次系统壁纸。">
                      <Input aria-label="壁纸更换检测间隔秒数" type="number" min={5} max={3600} className="w-full sm:w-28" value={String(settings.wallpaper.history.auto_record_interval_seconds ?? 30)} onChange={(event) => update('wallpaper.history.auto_record_interval_seconds', Math.max(5, Math.min(3600, Number(event.target.value) || 30)))} />
                    </Row>
                    <Row label="记录动态壁纸画面" description="动态壁纸同步到桌面的静态画面也会记入历史（约每 5 分钟一条）。">
                      <Switch aria-label="记录动态壁纸设置的壁纸" isSelected={settings.wallpaper.history.record_dynamic_snapshot ?? false} onChange={(v) => update('wallpaper.history.record_dynamic_snapshot', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                    </Row>
                  </>
                )}
                <Row label="最多保留记录" description="超出后自动删除最早的记录。">
                  <Input aria-label="最多保留壁纸历史记录" type="number" min={10} max={2000} className="w-full sm:w-28" value={String(settings.wallpaper.history.max_items)} onChange={(event) => update('wallpaper.history.max_items', Math.max(10, Math.min(2000, Number(event.target.value) || 10)))} />
                </Row>
                <Row label="加载预览图数量" description="历史页面预先加载缩略图的条数。">
                  <Input aria-label="壁纸历史预览图数量" type="number" min={0} max={settings.wallpaper.history.max_items} className="w-full sm:w-28" value={String(settings.wallpaper.history.preview_items)} onChange={(event) => update('wallpaper.history.preview_items', Math.max(0, Math.min(settings.wallpaper.history.max_items, Number(event.target.value) || 0)))} />
                </Row>
              </Section>
              <Separator />
              <Section title="在线壁纸地区" icon={ImageIcon} description="Bing 与 Windows 聚焦在线内容的地区偏好。">
                <Row label="Bing 壁纸" description="不同地区的 Bing 每日壁纸内容不同；首页 Bing 卡片与资源页默认使用该地区。">
                  <ComboBox aria-label="Bing 壁纸地区" className="w-full sm:w-40" selectedKey={resolveWallpaperMarket(settings.wallpaper.bing?.market)} onSelectionChange={(key) => update('wallpaper.bing.market', String(key))}>
                    <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
                    <ComboBox.Popover><ListBox>
                      {WALLPAPER_MARKETS.map((market) => (
                        <ListBox.Item key={market.id} id={market.id} textValue={market.label}>{market.label}</ListBox.Item>
                      ))}
                    </ListBox></ComboBox.Popover>
                  </ComboBox>
                </Row>
                <Row label="Windows 聚焦" description="在线聚焦图片的地区；本机已缓存的聚焦图片不受影响。">
                  <ComboBox aria-label="Windows 聚焦地区" className="w-full sm:w-40" selectedKey={resolveWallpaperMarket(settings.wallpaper.spotlight?.market)} onSelectionChange={(key) => update('wallpaper.spotlight.market', String(key))}>
                    <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
                    <ComboBox.Popover><ListBox>
                      {WALLPAPER_MARKETS.map((market) => (
                        <ListBox.Item key={market.id} id={market.id} textValue={market.label}>{market.label}</ListBox.Item>
                      ))}
                    </ListBox></ComboBox.Popover>
                  </ComboBox>
                </Row>
              </Section>
              <Separator />
              <Section title="壁纸源" icon={Layers} description="壁纸源页面的内容组织方式。">
                <Row label="合并显示" description="开启后所有壁纸源合并为一个列表浏览，关闭后按来源分组查看。">
                  <Switch aria-label="合并显示" isSelected={settings.wallpaper.sources?.merge_display ?? true} onChange={(v) => update('wallpaper.sources.merge_display', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
              </Section>
            </Card>
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="content">
          <div className="space-y-4">
            <PanelHeader title="内容" description="内容安全与壁纸源偏好" />
            <Card className="space-y-4 p-4">
              <Section title="内容安全" icon={ShieldAlert} description="控制成人内容的可见性。">
                <Row label="显示 NSFW 内容" description="开启后，壁纸源中标记为包含 NSFW 的 API 将会显示并可用。">
                  <Switch aria-label="显示 NSFW 内容" isSelected={settings.wallpaper.allow_NSFW} onChange={(v) => {
                    if (v) {
                      setNsfwConfirmAdult(false);
                      setNsfwConfirmLegal(false);
                      setNsfwDialogOpen(true);
                    } else {
                      update('wallpaper.allow_NSFW', false);
                    }
                  }}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
              </Section>
              <Separator />
              <Section title="Pixiv" icon={Tags} description="插画社区 Pixiv 的收藏行为。">
                <Row label="收藏时添加作品标签" description="收藏作品时，将作品自带的标签一并保存到收藏信息。">
                  <Switch aria-label="Pixiv 收藏时添加作品标签" isSelected={settings.wallpaper.pixiv?.include_artwork_tags_in_favorites ?? true} onChange={(v) => update('wallpaper.pixiv.include_artwork_tags_in_favorites', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <Row label="图片来源" description="搜索、排行榜和作品详情使用的 Pixiv 图片源。官方源由本机直接访问 Pixiv CDN，不使用第三方反代，可能受网络限制；切换后新加载的图片生效。">
                  <ComboBox aria-label="Pixiv 图片来源" className="w-full sm:w-52" selectedKey={settings.wallpaper.pixiv?.image_proxy || 'yuki'} onSelectionChange={(key) => update('wallpaper.pixiv.image_proxy', String(key))}>
                    <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
                    <ComboBox.Popover><ListBox>
                      <ListBox.Item id="official" textValue="官方源（不使用反代）">官方源（不使用反代）</ListBox.Item>
                      <ListBox.Item id="yuki" textValue="yuki.sh（默认）">yuki.sh（默认）</ListBox.Item>
                      <ListBox.Item id="azuremio" textValue="AzureMio EdgeOne">AzureMio EdgeOne</ListBox.Item>
                      <ListBox.Item id="qiusyan" textValue="QiuSYan Cloudflare">QiuSYan Cloudflare</ListBox.Item>
                    </ListBox></ComboBox.Popover>
                  </ComboBox>
                </Row>
                <p className="text-xs text-muted">
                  代理搭建参考：{' '}
                  <Link href="https://blog.azuremio.com/posts/pixiv-image-reverse-proxy-with-edgeone/" target="_blank" rel="noreferrer">AzureMio EdgeOne</Link>
                  {' · '}
                  <Link href="https://blog.qiusyan.top/posts/22066.html" target="_blank" rel="noreferrer">QiuSYan Cloudflare</Link>
                </p>
              </Section>
              <Separator />
              <Section title="IntelliMarkets" icon={Store} description="壁纸源市场的下载与连接偏好。">
                <Row label="镜像偏好" description="选择获取壁纸源清单的镜像，「自动」会挑选最快的可用镜像。">
                  <ComboBox aria-label="IntelliMarkets 镜像偏好" className="w-full sm:w-40" selectedKey={settings.im?.mirror_preference || 'auto'} onSelectionChange={(key) => update('im.mirror_preference', String(key))}>
                    <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
                    <ComboBox.Popover><ListBox>
                      <ListBox.Item id="auto" textValue="自动">自动</ListBox.Item>
                      <ListBox.Item id="github" textValue="GitHub">GitHub</ListBox.Item>
                      <ListBox.Item id="jsdelivr" textValue="jsDelivr">jsDelivr</ListBox.Item>
                      <ListBox.Item id="ghproxy" textValue="gh-proxy">gh-proxy</ListBox.Item>
                    </ListBox></ComboBox.Popover>
                  </ComboBox>
                </Row>
                <Row label="自动检查源可用性" description="定期检测已安装壁纸源是否可访问，结果展示在市场中。">
                  <Switch aria-label="自动检查 IntelliMarkets 源可用性" isSelected={settings.im?.auto_health_check !== false} onChange={(v) => update('im.auto_health_check', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
              </Section>
            </Card>
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="storage">
          <StorageSettingsPanel
            settings={settings}
            initialOverview={storageOverview}
            onOverviewChange={setStorageOverview}
            onSettingsChange={setLocalSettings}
            onUpdate={update}
          />
        </Tabs.Panel>

        <Tabs.Panel id="generate">
          <div className="space-y-4">
            <PanelHeader title="生成" description="AI 图片生成的默认参数与提供商" />
            <GenerateSettingsPanel settings={settings} onUpdate={update} />
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="sniff">
          <div className="space-y-4">
            <PanelHeader title="嗅探" description="网页嗅探请求与图片下载行为" />
            <Card className="space-y-4 p-4">
              <Section title="网页嗅探" icon={Globe} description="从网页中提取图片时的请求行为。">
                <Row label="User-Agent" description="抓取网页时使用的浏览器标识，部分站点依赖它返回内容。">
                  <Input fullWidth aria-label="嗅探 User-Agent" value={settings.sniff.user_agent} onChange={(e) => update('sniff.user_agent', e.target.value)} />
                </Row>
                <Row label="默认 Referer" description="部分图床要求携带来源页才会返回图片。">
                  <Input fullWidth aria-label="嗅探默认 Referer" value={settings.sniff.referer} onChange={(e) => update('sniff.referer', e.target.value)} />
                </Row>
                <Row label="自动使用输入链接作为 Referer" description="未手动指定 Referer 时，自动以输入的链接作为来源。">
                  <Switch aria-label="自动使用输入链接作为 Referer" isSelected={settings.sniff.use_source_as_referer} onChange={(v) => update('sniff.use_source_as_referer', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
                </Row>
                <Row label="请求超时 (秒)" description="超过该时间的页面请求会被中断。">
                  <Input aria-label="嗅探请求超时秒数" type="number" min={5} max={120} className="w-full sm:w-28" value={String(settings.sniff.timeout_seconds)} onChange={(e) => update('sniff.timeout_seconds', Math.max(5, Math.min(120, Number(e.target.value) || 5)))} />
                </Row>
                <Row label="单次最多提取" description="单次嗅探最多返回的图片数量。">
                  <Input aria-label="单次最多提取图片数" type="number" min={20} max={2000} className="w-full sm:w-28" value={String(settings.sniff.max_results)} onChange={(e) => update('sniff.max_results', Math.max(20, Math.min(2000, Number(e.target.value) || 20)))} />
                </Row>
              </Section>
              <Separator />
              <Section title="图片下载" icon={Download} description="嗅探结果与批量下载的传输设置。">
                <Row label="下载超时 (秒)" description="单个文件允许的最长下载时间。">
                  <Input aria-label="图片下载超时秒数" type="number" min={10} max={600} className="w-full sm:w-28" value={String(settings.download.timeout_seconds)} onChange={(e) => update('download.timeout_seconds', Math.max(10, Math.min(600, Number(e.target.value) || 10)))} />
                </Row>
                <Row label="批量下载并发数" description="同时进行的下载任务数，过高可能触发站点限流。">
                  <Input aria-label="批量下载并发数" type="number" min={1} max={8} className="w-full sm:w-28" value={String(settings.download.concurrent_tasks)} onChange={(e) => update('download.concurrent_tasks', Math.max(1, Math.min(8, Number(e.target.value) || 1)))} />
                </Row>
              </Section>
            </Card>
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="appearance">
          <div className="space-y-4">
            <PanelHeader title="外观" description="管理并定制界面主题" />
            <ThemeSettingsPanel />
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="plugins">
          <div className="space-y-4">
            <PanelHeader title="插件" description="安装、停用与移除声明式插件" />
            <PluginSettingsPanel />
          </div>
        </Tabs.Panel>

          <Tabs.Panel id="updates">
          <div className="space-y-4">
            <PanelHeader title="更新" description="应用的更新检查、下载与安装" />
            {activeTab === 'updates' && <UpdatePanel settings={settings} onUpdate={update} />}
          </div>
        </Tabs.Panel>

        <Tabs.Panel id="about">
          <div className="space-y-4">
            <PanelHeader title="关于" description="版本信息、赞助与开源许可" />
            <AboutPanel />
          </div>
        </Tabs.Panel>
      </Tabs>

        <Modal.Backdrop isOpen={nsfwDialogOpen} onOpenChange={setNsfwDialogOpen} isDismissable={false}>
        <Modal.Container size="sm">
          <Modal.Dialog className="min-w-[340px]">
            <Modal.Header><Modal.Heading>确认开启 NSFW 内容</Modal.Heading></Modal.Header>
            <Modal.Body>
              <div className="space-y-4">
                <p className="text-sm text-muted">
                  开启「显示 NSFW 内容」后，壁纸源中标记为包含 NSFW 的 API 将会显示并可用。请确认以下事项：
                </p>
                <div className="space-y-3">
                  <CheckboxGroup value={nsfwConfirmValue} onChange={handleNsfwConfirmChange}>
                    <Checkbox value="adult">
                      <Checkbox.Content className="flex-row items-center">
                        <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        <span className="whitespace-nowrap">我已年满 18 周岁</span>
                      </Checkbox.Content>
                    </Checkbox>
                    <Checkbox value="legal">
                      <Checkbox.Content className="flex-row items-center">
                        <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        <span className="whitespace-nowrap">我所在的国家/地区允许访问 NSFW 内容</span>
                      </Checkbox.Content>
                    </Checkbox>
                  </CheckboxGroup>
                </div>
                <div className="rounded-lg border border-border bg-surface-secondary p-3 text-xs text-muted leading-relaxed">
                  NSFW 内容可能包含不适宜在工作场合或公共场所查看的图片。本应用仅作为工具提供内容访问能力，不对第三方壁纸源的内容负责。访问此类内容须遵守当地法律法规，因违反相关规定而产生的后果由用户自行承担。
                </div>
              </div>
            </Modal.Body>
            <Modal.Footer>
              <Button variant="ghost" onPress={() => setNsfwDialogOpen(false)}>取消</Button>
              <Button
                isDisabled={!nsfwConfirmAdult || !nsfwConfirmLegal}
                onPress={() => {
                  update('wallpaper.allow_NSFW', true);
                  setNsfwDialogOpen(false);
                }}
              >
                确认开启
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}

const PERFORMANCE_ACTIONS: { id: DynamicWallpaperPerformanceAction; label: string }[] = [
  { id: 'keep_running', label: '保持运行' },
  { id: 'mute', label: '静音' },
  { id: 'pause', label: '暂停' },
  { id: 'stop', label: '停止（释放资源）' },
];

function PerformanceActionRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: DynamicWallpaperPerformanceAction;
  onChange: (value: DynamicWallpaperPerformanceAction) => void;
}) {
  return (
    <Row label={label}>
      <ComboBox
        aria-label={label}
        className="w-full sm:w-40"
        selectedKey={value}
        onSelectionChange={(key) => {
          const selected = String(key) as DynamicWallpaperPerformanceAction;
          if (PERFORMANCE_ACTIONS.some((action) => action.id === selected)) onChange(selected);
        }}
      >
        <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
        <ComboBox.Popover>
          <ListBox>
            {PERFORMANCE_ACTIONS.map((action) => (
              <ListBox.Item key={action.id} id={action.id} textValue={action.label}>
                {action.label}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </ComboBox.Popover>
      </ComboBox>
    </Row>
  );
}

const HITOKOTO_CATEGORIES: { id: string; label: string }[] = [
  { id: 'a', label: '动画' },
  { id: 'b', label: '漫画' },
  { id: 'c', label: '游戏' },
  { id: 'd', label: '文学' },
  { id: 'e', label: '原创' },
  { id: 'f', label: '来自网络' },
  { id: 'g', label: '其他' },
  { id: 'h', label: '影视' },
  { id: 'i', label: '诗词' },
  { id: 'j', label: '哲学' },
  { id: 'k', label: '抖机灵' },
  { id: 'l', label: '网易云' },
];

function HomePageCardsPanel({ settings, onUpdate }: {
  settings: AppSettings;
  onUpdate: (key: string, value: unknown) => void;
}) {
  const { contributions } = usePlugins();
  const pluginDescriptors = contributions.home_cards.map((card) => ({
    id: `${card.pluginId}:${card.id}`,
    label: card.label,
    description: card.description || `由插件「${card.plugin.name}」提供`,
    source: 'plugin' as const,
  }));
  const descriptors = [...BUILTIN_HOME_CARDS, ...pluginDescriptors];
  const availableIds = descriptors.map((descriptor) => descriptor.id);
  const all = resolveHomeCards(settings.home_page?.cards, availableIds);
  // 已配置但当前不可用的卡片（如插件被停用）保留在配置末尾，重新可用后恢复原设置。
  const orderedCards = all.filter((card) => availableIds.includes(card.id));
  const unavailableCards = all.filter((card) => !availableIds.includes(card.id));

  const persist = (next: HomePageCardConfig[]) => {
    onUpdate('home_page.cards', [...next, ...unavailableCards].map(({ id, visible }) => ({ id, visible })));
  };

  const setVisible = (id: string, visible: boolean) => {
    persist(orderedCards.map((card) => (card.id === id ? { ...card, visible } : card)));
  };

  const move = (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= orderedCards.length) return;
    const next = [...orderedCards];
    [next[index], next[target]] = [next[target], next[index]];
    persist(next);
  };

  return (
    <Section title="主页卡片" icon={LayoutGrid} description="选择主页显示的卡片，并用上下按钮调整显示顺序（从上到下）。插件提供的主页卡片也会出现在这里。">
      <div className="space-y-2">
        {orderedCards.map((card, index) => {
          const descriptor = descriptors.find((item) => item.id === card.id);
          if (!descriptor) return null;
          return (
            <div key={card.id} className="flex items-center gap-3 rounded-lg border border-border p-3">
              <div className="flex shrink-0 flex-col">
                <Button isIconOnly size="sm" variant="ghost" aria-label={`上移${descriptor.label}`} isDisabled={index === 0} onPress={() => move(index, -1)}><ArrowUp size={14} /></Button>
                <Button isIconOnly size="sm" variant="ghost" aria-label={`下移${descriptor.label}`} isDisabled={index === orderedCards.length - 1} onPress={() => move(index, 1)}><ArrowDown size={14} /></Button>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{descriptor.label}</span>
                  {descriptor.source === 'plugin' && <Chip size="sm" variant="soft"><Chip.Label>插件</Chip.Label></Chip>}
                </div>
                <div className="mt-0.5 text-xs text-muted">{descriptor.description}</div>
              </div>
              <Switch aria-label={`显示${descriptor.label}`} isSelected={card.visible} onChange={(visible) => setVisible(card.id, visible)}>
                <Switch.Control><Switch.Thumb /></Switch.Control>
              </Switch>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted">至少保留一张卡片时主页才不会空置；全部隐藏后主页会提示前往设置开启。</p>
    </Section>
  );
}

function HomePagePanel({ settings, onUpdate, onReload }: {
  settings: AppSettings;
  onUpdate: (key: string, value: unknown) => void;
  onReload: () => Promise<void>;
}) {
  const hp = settings.home_page;
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<{ content: string; from: string; from_who: string }>({ content: '', from: '', from_who: '' });

  const items: CustomSentence[] = hp.custom?.items || [];
  const categories: string[] = hp.hitokoto?.categories || [];
  const { contains } = useFilter({ sensitivity: 'base' });

  const startAdd = () => {
    setDraft({ content: '', from: '', from_who: '' });
    setEditingIndex(-1);
  };
  const startEdit = (index: number) => {
    setDraft({ content: items[index].content, from: items[index].from, from_who: items[index].from_who || '' });
    setEditingIndex(index);
  };
  const saveDraft = () => {
    const content = draft.content.trim();
    if (!content) return;
    const normalized: CustomSentence = {
      content,
      from: draft.from.trim(),
      from_who: draft.from_who.trim() || null,
    };
    const next = [...items];
    if (editingIndex !== null && editingIndex >= 0) {
      next[editingIndex] = normalized;
    } else {
      next.push(normalized);
    }
    onUpdate('home_page.custom.items', next);
    setEditingIndex(null);
  };
  const removeItem = (index: number) => {
    onUpdate('home_page.custom.items', items.filter((_, i) => i !== index));
  };

  const handleImport = async () => {
    const imported = await importCustomSentences();
    if (imported === null) return;
    if (imported.length === 0) {
      toast.info('文件中未找到有效语句', { timeout: 3000 });
      return;
    }
    await onReload();
    toast.success(`已导入 ${imported.length} 条语句`, { timeout: 3000 });
  };
  const handleExport = async () => {
    const path = await exportCustomSentences();
    if (path) toast.success('已导出', { timeout: 3000 });
  };

  return (
    <Section title="主页语句" icon={MessageSquareQuote} description="首页展示的一句话及其来源。">
      <Row label="语句来源" description="使用一言、诏预在线接口，或自定义语句库。">
        <ComboBox
          className="w-40"
          selectedKey={hp.source}
          onSelectionChange={(key) => onUpdate('home_page.source', String(key))}
        >
          <ComboBox.InputGroup>
            <Input />
            <ComboBox.Trigger />
          </ComboBox.InputGroup>
          <ComboBox.Popover>
            <ListBox>
              <ListBox.Item id="hitokoto" textValue="一言">一言</ListBox.Item>
              <ListBox.Item id="zhaoyu" textValue="诏预">诏预</ListBox.Item>
              <ListBox.Item id="custom" textValue="自定义">自定义</ListBox.Item>
            </ListBox>
          </ComboBox.Popover>
        </ComboBox>
      </Row>
      <Row label="显示作者"><Switch aria-label="显示作者" isSelected={hp.show_author} onChange={(v) => onUpdate('home_page.show_author', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch></Row>
      <Row label="显示来源"><Switch aria-label="显示来源" isSelected={hp.show_source} onChange={(v) => onUpdate('home_page.show_source', v)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch></Row>
      <Row label="当前壁纸刷新间隔 (秒)" description="首页壁纸预览自动刷新的周期。">
        <Input aria-label="当前壁纸刷新间隔秒数" type="number" min={10} max={600} className="w-full sm:w-28" value={String(hp.wallpaper_refresh_seconds)} onChange={(event) => onUpdate('home_page.wallpaper_refresh_seconds', Math.max(10, Math.min(600, Number(event.target.value) || 10)))} />
      </Row>

      {hp.source === 'hitokoto' && (
        <>
          <Row label="服务区域">
            <ComboBox
              className="w-40"
              selectedKey={hp.hitokoto?.region || 'domestic'}
              onSelectionChange={(key) => onUpdate('home_page.hitokoto.region', String(key))}
            >
              <ComboBox.InputGroup>
                <Input />
                <ComboBox.Trigger />
              </ComboBox.InputGroup>
              <ComboBox.Popover>
                <ListBox>
                  <ListBox.Item id="domestic" textValue="国内">国内</ListBox.Item>
                  <ListBox.Item id="international" textValue="国际">国际</ListBox.Item>
                </ListBox>
              </ComboBox.Popover>
            </ComboBox>
          </Row>
          <div className="space-y-2">
            <Label className="block text-sm">分类（留空表示全部）</Label>
            <Autocomplete
              className="w-full"
              placeholder="选择分类"
              selectionMode="multiple"
              aria-label="分类"
              value={categories}
              onChange={(keys) => onUpdate('home_page.hitokoto.categories', (keys as Key[]) || [])}
            >
              <Autocomplete.Trigger>
                <Autocomplete.Value>
                  {({ defaultChildren, isPlaceholder, state }: any) => {
                    if (isPlaceholder || state.selectedItems.length === 0) return defaultChildren;
                    const selectedIds = state.selectedItems.map((item: any) => String(item.key));
                    return (
                      <TagGroup
                        size="sm"
                        onRemove={(keys) => onUpdate('home_page.hitokoto.categories', categories.filter((c) => !keys.has(c)))}
                      >
                        <TagGroup.List>
                          {selectedIds.map((id: string) => {
                            const item = HITOKOTO_CATEGORIES.find((c) => c.id === id);
                            if (!item) return null;
                            return (
                              <Tag key={item.id} id={item.id}>{item.label}</Tag>
                            );
                          })}
                        </TagGroup.List>
                      </TagGroup>
                    );
                  }}
                </Autocomplete.Value>
                <Autocomplete.ClearButton />
                <Autocomplete.Indicator />
              </Autocomplete.Trigger>
              <Autocomplete.Popover>
                <Autocomplete.Filter filter={contains}>
                  <SearchField autoFocus name="search" variant="secondary">
                    <SearchField.Group>
                      <SearchField.SearchIcon />
                      <SearchField.Input placeholder="搜索分类..." />
                      <SearchField.ClearButton />
                    </SearchField.Group>
                  </SearchField>
                  <ListBox renderEmptyState={() => <EmptyState>未找到分类</EmptyState>}>
                    {HITOKOTO_CATEGORIES.map((c) => (
                      <ListBox.Item key={c.id} id={c.id} textValue={c.label}>
                        {c.label}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Autocomplete.Filter>
              </Autocomplete.Popover>
            </Autocomplete>
          </div>
        </>
      )}

      {hp.source === 'custom' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onPress={startAdd}><Plus size={14} /> 添加语句</Button>
            <Button size="sm" variant="secondary" onPress={handleImport}><Upload size={14} /> 导入</Button>
            <Button size="sm" variant="secondary" onPress={handleExport} isDisabled={items.length === 0}><Download size={14} /> 导出</Button>
          </div>
          {items.length === 0 ? (
            <p className="text-sm text-muted">还没有自定义语句，点击「添加语句」或「导入」开始。</p>
          ) : (
            <div className="space-y-2">
              {items.map((it, i) => (
                <div key={i} className="flex items-start gap-2 rounded-lg border border-border p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">{it.content}</p>
                    {(it.from_who || it.from) && (
                      <p className="mt-1 text-xs text-muted">
                        {it.from_who ? `—— ${it.from_who}` : ''}
                        {it.from ? `${it.from_who ? ' ' : ''}《${it.from}》` : ''}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button size="sm" variant="ghost" isIconOnly aria-label="编辑" onPress={() => startEdit(i)}><Pencil size={14} /></Button>
                    <Button size="sm" variant="ghost" isIconOnly aria-label="删除" className="text-danger" onPress={() => removeItem(i)}><Trash2 size={14} /></Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <Modal.Backdrop isOpen={editingIndex !== null} onOpenChange={(open) => !open && setEditingIndex(null)}>
        <Modal.Container size="sm">
          <Modal.Dialog>
            <Modal.Header><Modal.Heading>{editingIndex !== null && editingIndex >= 0 ? '编辑语句' : '添加语句'}</Modal.Heading></Modal.Header>
            <Modal.Body>
              <div className="space-y-3">
                <div>
                  <Label className="mb-1 block text-sm">内容</Label>
                  <TextArea
                    autoFocus
                    rows={3}
                    className="w-full"
                    value={draft.content}
                    onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                    placeholder="输入语句内容"
                  />
                </div>
                <div>
                  <Label className="mb-1 block text-sm">作者</Label>
                  <Input value={draft.from_who} onChange={(e) => setDraft({ ...draft, from_who: e.target.value })} placeholder="（可选）" />
                </div>
                <div>
                  <Label className="mb-1 block text-sm">来源</Label>
                  <Input value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} placeholder="（可选）例如：书名、出处" />
                </div>
              </div>
            </Modal.Body>
            <Modal.Footer>
              <Button variant="ghost" onPress={() => setEditingIndex(null)}>取消</Button>
              <Button onPress={saveDraft} isDisabled={!draft.content.trim()}>保存</Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Section>
  );
}

function SidebarSettingsPanel({ settings, onUpdate }: { settings: AppSettings; onUpdate: (key: string, value: unknown) => void }) {
  const { contributions } = usePlugins();
  const hidden = settings.ui.sidebar?.hidden || [];
  const startupPage = settings.startup.page || '/';
  const pluginPages = [...contributions.pages, ...contributions.resource_pages];
  const pluginItems = contributions.navigation
    .filter((item) => !item.location || item.location === 'sidebar')
    .flatMap((item) => {
      const route = item.route ?? pluginPages.find((page) => (
        page.pluginId === item.pluginId && page.id === item.page
      ))?.route;
      return route && !SIDEBAR_NAV_ITEMS.some((coreItem) => coreItem.route === route)
        ? [{ id: `${item.pluginId}:${item.id}`, label: item.label, route }]
        : [];
    });
  const sidebarItems = [...SIDEBAR_NAV_ITEMS, ...pluginItems];
  const setHidden = (id: string, visible: boolean) => {
    const next = visible ? hidden.filter((item) => item !== id) : [...new Set([...hidden, id])];
    onUpdate('ui.sidebar.hidden', next);
  };

  return (
    <Section title="左栏与启动页" icon={PanelLeft} description="隐藏不常用的功能，让左栏保持简洁。设置始终保留，隐藏的页面仍可通过其他页面链接或地址访问。">
      <div className="grid gap-2 sm:grid-cols-2">
        {sidebarItems.map((item) => (
          <Row key={item.id} label={item.label}>
            <Switch aria-label={`显示${item.label}`} isSelected={!hidden.includes(item.id)} onChange={(visible) => setHidden(item.id, visible)}>
              <Switch.Control><Switch.Thumb /></Switch.Control>
            </Switch>
          </Row>
        ))}
      </div>
      <Row label="应用启动时进入" description="仅在应用以默认首页启动时生效，打开指定链接或独立窗口时不会被覆盖。">
        <ComboBox
          aria-label="应用启动时进入的页面"
          className="w-full sm:w-48"
          selectedKey={sidebarItems.some((item) => item.route === startupPage) ? startupPage : '/'}
          onSelectionChange={(key) => {
            const next = String(key);
            if (sidebarItems.some((item) => item.route === next)) onUpdate('startup.page', next);
          }}
        >
          <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
          <ComboBox.Popover>
            <ListBox>
              {sidebarItems.map((item) => <ListBox.Item key={item.route} id={item.route} textValue={item.label}>{item.label}</ListBox.Item>)}
            </ListBox>
          </ComboBox.Popover>
        </ComboBox>
      </Row>
    </Section>
  );
}

function GenerateSettingsPanel({ settings, onUpdate }: { settings: AppSettings; onUpdate: (key: string, value: unknown) => void }) {
  const [mdProviders, setMdProviders] = useState<ModelsDevProvider[] | null>(null);
  const [mdLoading, setMdLoading] = useState(false);
  const [showAddBuiltin, setShowAddBuiltin] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState('');
  const [selectedModel, setSelectedModel] = useState('');
  const [builtinApiKey, setBuiltinApiKey] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProviderId, setEditingProviderId] = useState('');
  const [draft, setDraft] = useState<ImageProviderConfig | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelOptions, setModelOptions] = useState<ImageProviderModel[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [selectedModelKeys, setSelectedModelKeys] = useState<string[]>([]);
  const [manualModelId, setManualModelId] = useState('');

  const providers: ImageProviderConfig[] = settings.generate?.providers || [];
  const activeId = settings.generate?.active_provider_id || '';

  const loadMd = async () => {
    setMdLoading(true);
    try {
      const list = await fetchImageProviders();
      setMdProviders(list);
    } catch {
      setMdProviders([]);
    } finally {
      setMdLoading(false);
    }
  };

  const setProviders = (next: ImageProviderConfig[]) => {
    onUpdate('generate.providers', next);
  };

  const removeProvider = (id: string) => {
    if (id === POLLINATIONS_PROVIDER_ID) return;
    const next = providers.filter((p) => p.id !== id);
    setProviders(next);
    if (activeId === id) {
      onUpdate('generate.active_provider_id', next[0]?.id || '');
    }
  };

  const ensureUniqueId = (baseId: string): string => {
    let id = baseId;
    let suffix = 1;
    while (providers.some((p) => p.id === id)) {
      id = `${baseId}-${suffix}`;
      suffix++;
    }
    return id;
  };

  const insertProvider = (cfg: ImageProviderConfig) => {
    const uniqueId = ensureUniqueId(cfg.id);
    const finalCfg = { ...cfg, id: uniqueId };
    const next = [...providers, finalCfg];
    setProviders(next);
    if (!activeId) onUpdate('generate.active_provider_id', uniqueId);
    return finalCfg;
  };

  const addBuiltin = () => {
    if (!selectedProvider || !selectedModel || !builtinApiKey) return;
    const p = mdProviders?.find((x) => x.id === selectedProvider);
    if (!p) return;
    const cfg = parseProviderFromModelsDev(p, selectedModel, builtinApiKey);
    insertProvider(cfg);
    setShowAddBuiltin(false);
    setSelectedProvider('');
    setSelectedModel('');
    setBuiltinApiKey('');
  };

  const openCreateProvider = () => {
    setEditingProviderId('');
    setDraft({
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: '',
      format: 'openai-compatible',
      endpoint: DEFAULT_ENDPOINT,
      apiKey: '',
      model: '',
      modelName: '',
      models: [],
    });
    setManualModelId('');
    setEditorOpen(true);
  };

  const openEditProvider = (provider: ImageProviderConfig) => {
    const models = getImageProviderModels(provider);
    const selected = models.find((model) => model.id === provider.model) || models[0];
    setEditingProviderId(provider.id);
    setDraft({
      ...provider,
      models,
      model: selected?.id || '',
      modelName: selected?.name || '',
    });
    setManualModelId('');
    setEditorOpen(true);
  };

  const closeEditor = () => {
    setEditorOpen(false);
  };

  const updateDraft = (patch: Partial<ImageProviderConfig>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const saveProvider = () => {
    if (!draft) return;
    const name = draft.name.trim();
    const endpoint = draft.endpoint.trim();
    const models = getImageProviderModels(draft);
    const apiKey = draft.apiKey.trim();
    const isBuiltin = draft.id === POLLINATIONS_PROVIDER_ID;
    if (!name || !endpoint || models.length === 0 || (!isBuiltin && !apiKey)) return;
    const selected = models.find((model) => model.id === draft.model) || models[0];
    const nextProvider: ImageProviderConfig = {
      ...draft,
      name,
      endpoint,
      apiKey,
      models,
      model: selected.id,
      modelName: selected.name,
    };
    if (editingProviderId && providers.some((provider) => provider.id === editingProviderId)) {
      setProviders(providers.map((provider) => (
        provider.id === editingProviderId ? nextProvider : provider
      )));
    } else {
      insertProvider(nextProvider);
    }
    closeEditor();
  };

  const addManualModel = () => {
    if (!draft) return;
    const modelId = manualModelId.trim();
    if (!modelId) return;
    const models = getImageProviderModels(draft);
    if (!models.some((model) => model.id === modelId)) {
      models.push({ id: modelId, name: modelId });
    }
    const selected = models.find((model) => model.id === draft.model) || models[0];
    setDraft({
      ...draft,
      models,
      model: selected?.id || '',
      modelName: selected?.name || '',
    });
    setManualModelId('');
  };

  const removeDraftModel = (modelId: string) => {
    if (!draft) return;
    const models = getImageProviderModels(draft).filter((model) => model.id !== modelId);
    const selected = models.find((model) => model.id === draft.model) || models[0];
    setDraft({
      ...draft,
      models,
      model: selected?.id || '',
      modelName: selected?.name || '',
    });
  };

  const fetchModelsFromUpstream = async () => {
    if (!draft || !draft.endpoint.trim()) return;
    setFetchingModels(true);
    try {
      const models = await listProviderModels({
        endpoint: draft.endpoint.trim(),
        apiKey: draft.apiKey.trim(),
        format: draft.format,
        customHeaders: draft.customHeaders,
      });
      setModelOptions(models);
      setModelSearch('');
      const existingIds = new Set(getImageProviderModels(draft).map((model) => model.id));
      setSelectedModelKeys(models.filter((model) => existingIds.has(model.id)).map((model) => model.id));
      if (models.length === 0) {
        toast.warning('上游没有返回可用模型', { timeout: 0 });
        return;
      }
      setEditorOpen(false);
      setModelPickerOpen(true);
    } catch (error) {
      toast.danger('获取模型失败', {
        description: error instanceof Error ? error.message : '请检查端点和 API Key',
        timeout: 0,
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const cancelModelPicker = () => {
    setModelPickerOpen(false);
    if (draft) setEditorOpen(true);
  };

  const applySelectedModels = () => {
    const selected = modelOptions.filter((model) => selectedModelKeys.includes(model.id));
    if (!draft || selected.length === 0) return;
    const merged = new Map(getImageProviderModels(draft).map((model) => [model.id, model]));
    for (const model of selected) merged.set(model.id, model);
    const models = [...merged.values()];
    const current = models.find((model) => model.id === draft.model) || models[0];
    setDraft({
      ...draft,
      models,
      model: current?.id || '',
      modelName: current?.name || '',
    });
    setModelPickerOpen(false);
    setEditorOpen(true);
  };

  const filteredModelOptions = useMemo(() => {
    const query = modelSearch.trim().toLocaleLowerCase();
    if (!query) return modelOptions;
    return modelOptions.filter((model) => (
      `${model.name}\n${model.id}`.toLocaleLowerCase().includes(query)
    ));
  }, [modelOptions, modelSearch]);

  const currentMdProvider = mdProviders?.find((p) => p.id === selectedProvider);
  const draftIsBuiltin = draft?.id === POLLINATIONS_PROVIDER_ID;
  const draftModels = draft ? getImageProviderModels(draft) : [];
  const canSaveDraft = Boolean(
    draft
    && draft.name.trim()
    && draft.endpoint.trim()
    && draftModels.length > 0
    && (draftIsBuiltin || draft.apiKey.trim()),
  );

  return (
    <>
    <Card className="space-y-4 p-4">
      <Section title="生成默认值" icon={Sparkles} description="生成页面的默认参数，每次生成时可单独调整。">
        <Row label="图片尺寸" description="生成图片的默认分辨率。">
          <ComboBox aria-label="默认生成图片尺寸" className="w-full sm:w-44" selectedKey={settings.generate.default_size} onSelectionChange={(key) => onUpdate('generate.default_size', String(key))}>
            <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
            <ComboBox.Popover><ListBox>
              {IMAGE_SIZE_OPTIONS.map((size) => <ListBox.Item key={size} id={size} textValue={size}>{size}</ListBox.Item>)}
            </ListBox></ComboBox.Popover>
          </ComboBox>
        </Row>
        <Row label="每批图片数量" description="单次生成同时产出的图片张数。">
          <Input aria-label="默认每批生成图片数量" type="number" min={1} max={MAX_IMAGES_PER_BATCH} className="w-full sm:w-28" value={String(settings.generate.default_n)} onChange={(event) => onUpdate('generate.default_n', Math.max(1, Math.min(MAX_IMAGES_PER_BATCH, Number(event.target.value) || 1)))} />
        </Row>
        <Row label="返回格式" description="优先使用 URL 返回；个别提供商仅支持 Base64 数据。">
          <ComboBox aria-label="默认图片返回格式" className="w-full sm:w-44" selectedKey={settings.generate.default_response_format} onSelectionChange={(key) => onUpdate('generate.default_response_format', String(key))}>
            <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
            <ComboBox.Popover><ListBox>
              <ListBox.Item id="url" textValue="图片 URL">图片 URL</ListBox.Item>
              <ListBox.Item id="b64_json" textValue="Base64 数据">Base64 数据</ListBox.Item>
            </ListBox></ComboBox.Popover>
          </ComboBox>
        </Row>
        <Row label="图片质量" description="质量越高细节越丰富，消耗也更多。">
          <ComboBox aria-label="默认生成图片质量" className="w-full sm:w-44" selectedKey={settings.generate.default_quality} onSelectionChange={(key) => onUpdate('generate.default_quality', String(key))}>
            <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
            <ComboBox.Popover><ListBox>
              {IMAGE_QUALITY_OPTIONS.map((quality) => (
                <ListBox.Item key={quality} id={quality} textValue={quality === 'auto' ? '自动' : quality === 'low' ? '低' : quality === 'medium' ? '中' : '高'}>
                  {quality === 'auto' ? '自动' : quality === 'low' ? '低' : quality === 'medium' ? '中' : '高'}
                </ListBox.Item>
              ))}
            </ListBox></ComboBox.Popover>
          </ComboBox>
        </Row>
      </Section>

      <Separator />

      <Section title="记录与隐私" icon={ShieldCheck} description="提示词与生成记录仅保存在本机。">
        <Row label="记住最近提示词" description="在生成页快速复用最近输入的提示词。">
          <Switch aria-label="记住最近提示词" isSelected={settings.generate.remember_prompts} onChange={(value) => onUpdate('generate.remember_prompts', value)}><Switch.Control><Switch.Thumb /></Switch.Control></Switch>
        </Row>
        {settings.generate.remember_prompts && (
          <Row label="提示词历史数量" description="保存在本地的最近提示词条数。">
            <Input aria-label="提示词历史数量" type="number" min={1} max={50} className="w-full sm:w-28" value={String(settings.generate.prompt_history_limit)} onChange={(event) => onUpdate('generate.prompt_history_limit', Math.max(1, Math.min(50, Number(event.target.value) || 1)))} />
          </Row>
        )}
        <Row label="生成记录保留数量" description="超出后自动清理最早的生成记录。">
          <Input aria-label="生成记录保留数量" type="number" min={10} max={500} className="w-full sm:w-28" value={String(settings.generate.history_max_items)} onChange={(event) => onUpdate('generate.history_max_items', Math.max(10, Math.min(500, Number(event.target.value) || 10)))} />
        </Row>
        <Row label="本地提示词历史" description="清除后无法恢复。">
          <Button size="sm" variant="secondary" onPress={() => {
            window.localStorage.removeItem('ltw:generate:prompt-history');
            toast.success('提示词历史已清除', { timeout: 2500 });
          }}><Trash2 size={14} /> 清除</Button>
        </Row>
      </Section>

      <Separator />

      <Section title="已配置的提供商" icon={Server} description="选择当前用于 AI 图片生成的服务提供商。">
        {providers.length === 0 && (
          <p className="text-sm text-muted">尚未配置任何图片生成提供商</p>
        )}
        <RadioGroup
          value={activeId}
          onChange={(v) => onUpdate('generate.active_provider_id', v)}
          className="space-y-2"
        >
          {providers.map((p) => {
            const isBuiltin = p.id === POLLINATIONS_PROVIDER_ID;
            const isAccountProvider = p.format === 'little-tree-ai';
            const providerModels = getImageProviderModels(p);
            return (
              <Radio
                key={p.id}
                value={p.id}
                className={`flex items-center justify-between rounded-lg border p-3 ${activeId === p.id ? 'border-primary bg-primary/5' : 'border-border'}`}
              >
                <div className="flex flex-1 items-center gap-3">
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <Radio.Content>
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {p.name}
                      {isBuiltin && (
                        <Chip size="sm" variant="secondary">
                          <Chip.Label>内置</Chip.Label>
                        </Chip>
                      )}
                      {isAccountProvider && (
                        <Chip size="sm" variant="soft">
                          <Chip.Label>账号</Chip.Label>
                        </Chip>
                      )}
                    </div>
                    <div className="text-xs text-muted">
                      {p.endpoint} · {p.model}
                      {providerModels.length > 1 ? ` · 共 ${providerModels.length} 个模型` : ''}
                    </div>
                  </Radio.Content>
                </div>
                <div className="flex items-center gap-1">
                  {!isAccountProvider && (
                    <Button isIconOnly variant="ghost" size="sm" aria-label={`编辑 ${p.name}`} onPress={() => openEditProvider(p)}>
                      <Pencil size={14} />
                    </Button>
                  )}
                  {!isBuiltin && !isAccountProvider && (
                    <Button isIconOnly variant="ghost" size="sm" aria-label={`删除 ${p.name}`} onPress={() => removeProvider(p.id)}>
                      <Trash2 size={14} className="text-danger" />
                    </Button>
                  )}
                </div>
              </Radio>
            );
          })}
        </RadioGroup>
      </Section>

      <Separator />

      <Section title="添加提供商" icon={Plus} description="从 models.dev 目录快速添加，或接入任意 OpenAI 兼容接口。">
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onPress={() => { setShowAddBuiltin(!showAddBuiltin); if (!mdProviders) loadMd(); }}>
            <Wand2 size={14} /> 从 models.dev 添加
          </Button>
          <Button size="sm" variant="secondary" onPress={openCreateProvider}>
            <Plus size={14} /> 自定义提供商
          </Button>
        </div>

        {showAddBuiltin && (
          <div className="mt-3 space-y-3 rounded-lg border border-border p-3">
            {mdLoading && <p className="text-sm text-muted">加载中...</p>}
            {mdProviders && (
              <>
                <div>
                  <Label className="mb-1 block text-xs text-muted">提供商</Label>
                  <ComboBox
                    className="w-full"
                    selectedKey={selectedProvider || null}
                    onSelectionChange={(key) => { setSelectedProvider(String(key || '')); setSelectedModel(''); }}
                  >
                    <ComboBox.InputGroup>
                      <Input placeholder="选择提供商" />
                      <ComboBox.Trigger />
                    </ComboBox.InputGroup>
                    <ComboBox.Popover>
                      <ListBox>
                        {mdProviders.map((p) => (
                          <ListBox.Item key={p.id} id={p.id} textValue={`${p.name} (${p.models.length} 个模型)`}>
                            {p.name} ({p.models.length} 个模型)
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </ComboBox.Popover>
                  </ComboBox>
                </div>
                {currentMdProvider && (
                  <div>
                    <Label className="mb-1 block text-xs text-muted">模型</Label>
                    <ComboBox
                      className="w-full"
                      selectedKey={selectedModel || null}
                      onSelectionChange={(key) => setSelectedModel(String(key || ''))}
                    >
                      <ComboBox.InputGroup>
                        <Input placeholder="选择模型" />
                        <ComboBox.Trigger />
                      </ComboBox.InputGroup>
                      <ComboBox.Popover>
                        <ListBox>
                          {currentMdProvider.models.map((m) => (
                            <ListBox.Item key={m.id} id={m.id} textValue={m.name}>
                              {m.name}
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </ComboBox.Popover>
                    </ComboBox>
                  </div>
                )}
                <div>
                  <Label className="mb-1 block text-xs text-muted">API Key</Label>
                  <Input
                    type="password"
                    fullWidth
                    value={builtinApiKey}
                    onChange={(e) => setBuiltinApiKey(e.target.value)}
                    placeholder="输入 API Key"
                  />
                </div>
                <Button size="sm" onPress={addBuiltin} isDisabled={!selectedProvider || !selectedModel || !builtinApiKey}>添加</Button>
              </>
            )}
          </div>
        )}
      </Section>
    </Card>

    <Modal.Backdrop isOpen={editorOpen} onOpenChange={(open) => { if (!open) closeEditor(); }}>
      <Modal.Container size="md">
        <Modal.Dialog className="sm:max-w-lg">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
              <Server size={20} />
            </Modal.Icon>
            <Modal.Heading>{editingProviderId ? '编辑提供商' : '添加提供商'}</Modal.Heading>
            <p className="text-sm text-muted">渠道参数会立即生效，可从上游读取可用模型。</p>
          </Modal.Header>
          <Modal.Body>
            {draft && (
              <div className="space-y-3">
                <div>
                  <Label className="mb-1 block text-xs text-muted">名称</Label>
                  <Input
                    fullWidth
                    value={draft.name}
                    onChange={(event) => updateDraft({ name: event.target.value })}
                    placeholder="例如：OpenAI"
                  />
                </div>
                <div>
                  <Label className="mb-1 block text-xs text-muted">端点 (Base URL)</Label>
                  <Input
                    fullWidth
                    value={draft.endpoint}
                    onChange={(event) => updateDraft({ endpoint: event.target.value })}
                    placeholder={DEFAULT_ENDPOINT}
                    disabled={draftIsBuiltin}
                  />
                  <p className="mt-1 text-xs text-muted">
                    {draftIsBuiltin ? '内置渠道的端点由应用维护。' : 'OpenAI 兼容接口地址，例如 https://api.openai.com/v1。'}
                  </p>
                </div>
                <div>
                  <Label className="mb-1 block text-xs text-muted">API Key</Label>
                  <Input
                    type="password"
                    fullWidth
                    value={draft.apiKey}
                    onChange={(event) => updateDraft({ apiKey: event.target.value })}
                    placeholder={draftIsBuiltin ? '内置渠道无需 API Key' : '输入 API Key'}
                    disabled={draftIsBuiltin}
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-muted">模型</Label>
                      <Chip size="sm" variant="secondary">
                        <Chip.Label>{draftModels.length} 个</Chip.Label>
                      </Chip>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => void fetchModelsFromUpstream()}
                      isDisabled={fetchingModels || !draft.endpoint.trim()}
                    >
                      {fetchingModels ? <Spinner size="sm" color="current" /> : <RefreshCw size={14} />}
                      从上游获取
                    </Button>
                  </div>
                  {draftModels.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted">
                      尚未添加模型，可从上游获取或手动添加
                    </p>
                  ) : (
                    <div className="max-h-44 space-y-2 overflow-y-auto">
                      {draftModels.map((model) => (
                        <div
                          key={model.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <div className="flex min-w-0 flex-col">
                              <span className="truncate text-sm">{model.name}</span>
                              {model.name !== model.id && (
                                <span className="truncate text-xs text-muted">{model.id}</span>
                              )}
                            </div>
                            {model.id === draft.model && (
                              <Chip size="sm" color="success" variant="soft">
                                <Chip.Label>当前</Chip.Label>
                              </Chip>
                            )}
                          </div>
                          <Button
                            isIconOnly
                            size="sm"
                            variant="ghost"
                            aria-label={`删除模型 ${model.name}`}
                            onPress={() => removeDraftModel(model.id)}
                          >
                            <X size={14} className="text-danger" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="mt-2 flex gap-2">
                    <Input
                      fullWidth
                      value={manualModelId}
                      onChange={(event) => setManualModelId(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          addManualModel();
                        }
                      }}
                      placeholder="手动添加模型 ID，例如 gpt-image-1"
                    />
                    <Button variant="secondary" onPress={addManualModel} isDisabled={!manualModelId.trim()}>
                      添加
                    </Button>
                  </div>
                  <p className="mt-1 text-xs text-muted">从上游获取会请求端点的 /models 接口，并在弹窗中多选模型。</p>
                </div>
              </div>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="ghost" onPress={closeEditor}>取消</Button>
            <Button onPress={saveProvider} isDisabled={!canSaveDraft}>
              {editingProviderId ? '保存' : '添加'}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>

    <Modal.Backdrop
      isOpen={modelPickerOpen}
      onOpenChange={(open) => { if (!open) cancelModelPicker(); }}
    >
      <Modal.Container size="md">
        <Modal.Dialog className="sm:max-w-lg">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
              <Wand2 size={20} />
            </Modal.Icon>
            <Modal.Heading>选择模型</Modal.Heading>
            <p className="text-sm text-muted">
              上游返回 {modelOptions.length} 个模型 · 已选 {selectedModelKeys.length} 个
              {draft ? ` · ${draft.endpoint}` : ''}
            </p>
          </Modal.Header>
          <Modal.Body>
            <div className="space-y-3">
              <SearchField value={modelSearch} onChange={setModelSearch}>
                <Label className="sr-only">搜索模型</Label>
                <SearchField.Group>
                  <SearchField.SearchIcon />
                  <SearchField.Input placeholder="搜索模型名称或 ID…" />
                  <SearchField.ClearButton />
                </SearchField.Group>
              </SearchField>
              {filteredModelOptions.length === 0 ? (
                <EmptyState>没有匹配的模型</EmptyState>
              ) : (
                <ListBox
                  aria-label="上游模型"
                  selectionMode="multiple"
                  selectedKeys={new Set(selectedModelKeys)}
                  onSelectionChange={(keys) => {
                    if (keys === 'all') {
                      setSelectedModelKeys(modelOptions.map((model) => model.id));
                    } else {
                      setSelectedModelKeys(Array.from(keys).map(String));
                    }
                  }}
                  className="max-h-72 overflow-y-auto"
                >
                  {filteredModelOptions.map((model) => (
                    <ListBox.Item key={model.id} id={model.id} textValue={`${model.name} ${model.id}`}>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-sm">{model.name}</span>
                        {model.name !== model.id && (
                          <span className="truncate text-xs text-muted">{model.id}</span>
                        )}
                      </div>
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              )}
            </div>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="ghost" onPress={cancelModelPicker}>返回</Button>
            <Button onPress={applySelectedModels} isDisabled={selectedModelKeys.length === 0}>
              添加选中模型
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
    </>
  );
}

function formatUpdateDate(value: string): string {
  if (!value) return '未提供';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '未知大小';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function UpdateReleaseNotes({ content }: { content: string }) {
  return (
    <Markdown
      skipHtml
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => (
          <a
            href={href}
            className="inline-flex items-center gap-1 text-primary underline underline-offset-2"
            onClick={(event) => {
              event.preventDefault();
              if (href) void openUrl(href);
            }}
          >
            {children}
            <ExternalLink size={12} />
          </a>
        ),
      }}
    >
      {content}
    </Markdown>
  );
}

function UpdatePanel({ settings, onUpdate }: {
  settings: AppSettings;
  onUpdate: (key: string, value: unknown) => void;
}) {
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [download, setDownload] = useState<UpdateDownloadStatus | null>(null);
  const [installing, setInstalling] = useState(false);

  const runCheck = async (channel = settings.updates.channel) => {
    setChecking(true);
    setError(null);
    try {
      const updateResult = await checkForUpdates(channel);
      setResult(updateResult);
      notifyForcedUpdateDetected(updateResult);
    } catch (checkError: unknown) {
      setError(checkError instanceof Error ? checkError.message : '无法获取更新信息');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void runCheck();
    void getUpdateDownloadStatus().then(setDownload).catch(() => undefined);
  }, []);

  const downloadActive = download?.phase === 'downloading' || download?.phase === 'verifying';
  useEffect(() => {
    if (!downloadActive) return undefined;
    const timer = window.setInterval(() => {
      void getUpdateDownloadStatus().then(setDownload).catch(() => undefined);
    }, 500);
    return () => window.clearInterval(timer);
  }, [downloadActive]);

  const beginDownload = async () => {
    if (!result?.package) return;
    try {
      setDownload(await startUpdateDownload(result.latest_version, result.package));
      toast.success('已开始后台下载', { description: '离开此页面或隐藏窗口不会中断下载。' });
    } catch (downloadError: unknown) {
      toast.danger('无法下载更新', {
        description: downloadError instanceof Error ? downloadError.message : '请稍后重试',
        timeout: 0,
      });
    }
  };

  const installUpdate = async () => {
    setInstalling(true);
    try {
      await installDownloadedUpdate();
      setDownload((current) => current ? { ...current, phase: 'installing' } : current);
      toast.success('正在安装更新', { description: '应用即将退出，安装完成后会自动重新启动。' });
    } catch (installError: unknown) {
      toast.danger('无法安装更新', {
        description: installError instanceof Error ? installError.message : '请稍后重试',
        timeout: 0,
      });
      setInstalling(false);
    }
  };

  const channels = result?.channels.length
    ? result.channels
    : [{ id: settings.updates.channel, name: settings.updates.channel, description: '', order: 0 }];
  const selectedChannel = result?.selected_channel || settings.updates.channel;
  const selectedChannelInfo = channels.find((channel) => channel.id === selectedChannel);

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-4">
        <Section title="更新设置" icon={RefreshCw} description="应用的更新检查与安装方式。">
          <Row label="自动检查更新" description="启动时在后台检查新版本。">
            <Switch aria-label="自动检查更新" isSelected={settings.updates.auto_check} onChange={(value) => onUpdate('updates.auto_check', value)}>
              <Switch.Control><Switch.Thumb /></Switch.Control>
            </Switch>
          </Row>
          <Row label="更新渠道" description="不同渠道的版本节奏与稳定性可能不同。">
            <ComboBox
              aria-label="更新渠道"
              className="w-full sm:w-48"
              selectedKey={selectedChannel}
              onSelectionChange={(key) => {
                const channel = String(key);
                onUpdate('updates.channel', channel);
                setResult((current) => current ? { ...current, selected_channel: channel } : current);
                void runCheck(channel);
              }}
            >
              <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
              <ComboBox.Popover>
                <ListBox>
                  {channels.map((channel) => (
                    <ListBox.Item key={channel.id} id={channel.id} textValue={channel.name}>
                      {channel.name}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </ComboBox.Popover>
            </ComboBox>
          </Row>
          <Row label="下载镜像" description="安装包托管在 GitHub，通过镜像前缀加速下载；安装前仍会进行 SHA-256 校验。">
            <ComboBox
              aria-label="更新下载镜像"
              className="w-full sm:w-48"
              selectedKey={settings.updates.mirror || 'direct'}
              onSelectionChange={(key) => onUpdate('updates.mirror', key === 'direct' ? '' : String(key))}
            >
              <ComboBox.InputGroup><Input /><ComboBox.Trigger /></ComboBox.InputGroup>
              <ComboBox.Popover>
                <ListBox>
                  <ListBox.Item id="https://gh-proxy.org/" textValue="gh-proxy.org（默认）">gh-proxy.org（默认）</ListBox.Item>
                  <ListBox.Item id="https://cdn.gh-proxy.org/" textValue="cdn.gh-proxy.org">cdn.gh-proxy.org</ListBox.Item>
                  <ListBox.Item id="https://axisnow.gh-proxy.org/" textValue="axisnow.gh-proxy.org">axisnow.gh-proxy.org</ListBox.Item>
                  <ListBox.Item id="https://gh.xmly.dev/" textValue="gh.xmly.dev">gh.xmly.dev</ListBox.Item>
                  <ListBox.Item id="direct" textValue="直接连接（不使用镜像）">直接连接（不使用镜像）</ListBox.Item>
                </ListBox>
              </ComboBox.Popover>
            </ComboBox>
          </Row>
          {selectedChannelInfo?.description && <p className="text-xs leading-relaxed text-muted">{selectedChannelInfo.description}</p>}
        </Section>
      </Card>

      <Card className="space-y-4 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${error ? 'bg-danger/10 text-danger' : result ? (result.has_update ? 'bg-primary/10 text-primary' : 'bg-success/10 text-success') : 'bg-surface-secondary text-muted'}`}>
              {error ? <AlertCircle size={20} /> : result?.has_update ? <Download size={20} /> : result ? <CheckCircle2 size={20} /> : <Info size={20} />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">
                  {error ? '检查更新失败' : result?.has_update ? `发现新版本 v${result.latest_version}` : result ? '当前已是最新版本' : '尚未检查更新'}
                </h3>
                {result?.has_update && result.force_update && <Chip color="danger" variant="soft" size="sm">必须更新</Chip>}
                {result && <Chip color={result.has_update ? 'accent' : 'success'} variant="soft" size="sm">{selectedChannelInfo?.name || result.selected_channel}</Chip>}
              </div>
              <p className="mt-1 text-sm text-muted">
                {error || (result ? `当前 v${result.current_version}，最新 v${result.latest_version}` : '点击右侧按钮从更新服务获取最新版本。')}
              </p>
            </div>
          </div>
          <Button variant="secondary" isPending={checking} onPress={() => void runCheck()}>
            {({ isPending }) => <>{isPending ? <Spinner color="current" size="sm" /> : <RefreshCw size={15} />}{isPending ? '正在检查' : '检查更新'}</>}
          </Button>
        </div>

        {result && (
          <>
            <Separator />
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-secondary p-3">
                <span className="text-muted">适用平台</span>
                <span className="font-mono">{result.platform} / {result.architecture}</span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-secondary p-3">
                <span className="flex items-center gap-1.5 text-muted"><CalendarDays size={14} />发布时间</span>
                <span>{formatUpdateDate(result.release_date)}</span>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-muted">更新说明</h3>
              {result.release_note.trim() ? (
                <div className="rounded-lg bg-surface-secondary p-4 text-sm leading-6 text-wrap-pretty [&_a]:break-words [&_blockquote]:my-3 [&_blockquote]:border-l-3 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_code]:rounded [&_code]:bg-surface-tertiary [&_code]:px-1.5 [&_code]:py-0.5 [&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mb-2 [&_h3]:mt-3 [&_h3]:font-semibold [&_hr]:my-4 [&_hr]:border-border [&_li]:my-1 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-surface-tertiary [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:p-2 [&_th]:border [&_th]:border-border [&_th]:bg-surface-tertiary [&_th]:p-2 [&_th]:text-left [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6">
                  <UpdateReleaseNotes content={result.release_note} />
                </div>
              ) : <p className="text-sm text-muted">此版本未提供更新说明。</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {result.has_update && result.package?.download_url && (
                download?.version === result.latest_version && download.phase === 'downloaded' ? (
                  <Button isPending={installing} onPress={() => void installUpdate()}>
                    {({ isPending }) => <>{isPending ? <Spinner color="current" size="sm" /> : <Package size={15} />}{isPending ? '正在启动安装' : '静默安装并重启'}</>}
                  </Button>
                ) : (
                  <Button
                    isDisabled={downloadActive || download?.phase === 'installing'}
                    onPress={() => void beginDownload()}
                  >
                    {downloadActive ? <Spinner color="current" size="sm" /> : <Download size={15} />}
                    {downloadActive ? '正在后台下载' : '后台下载更新'}
                    <span className="text-xs opacity-75">{formatFileSize(result.package.size_bytes)}</span>
                  </Button>
                )
              )}
              {result.release_notes_url && (
                <Button variant="secondary" onPress={() => void openUrl(result.release_notes_url)}>
                  <ExternalLink size={15} />查看发布页面
                </Button>
              )}
              {result.has_update && !result.package?.download_url && <p className="text-xs text-muted">当前平台暂无可用安装包，请前往发布页面查看。</p>}
            </div>

            {download?.version === result.latest_version && download.phase !== 'idle' && (
              <div className="space-y-2 rounded-lg bg-surface-secondary p-3">
                {(download.phase === 'downloading' || download.phase === 'verifying') && (
                  <ProgressBar
                    aria-label={download.phase === 'verifying' ? '正在校验安装包' : '更新下载进度'}
                    isIndeterminate={download.total_bytes <= 0}
                    value={download.progress}
                  >
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <Label>{download.phase === 'verifying' ? '正在校验安装包' : '正在后台下载'}</Label>
                      <span className="text-xs tabular-nums text-muted">
                        {formatFileSize(download.received_bytes)}{download.total_bytes > 0 ? ` / ${formatFileSize(download.total_bytes)} · ${Math.round(download.progress)}%` : ''}
                      </span>
                    </div>
                    <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
                  </ProgressBar>
                )}
                {download.phase === 'downloaded' && <p className="text-sm text-success">安装包已下载并通过 SHA-256 校验，可以静默安装。</p>}
                {download.phase === 'installing' && <p className="text-sm text-muted">正在启动 NSIS 静默安装，应用即将退出...</p>}
                {download.phase === 'error' && <p className="text-sm text-danger">下载失败：{download.error}</p>}
              </div>
            )}

            {result.has_update && result.package?.sha256 && (
              <p className="break-all font-mono text-[11px] text-muted">SHA-256: {result.package.sha256}</p>
            )}
          </>
        )}
      </Card>

      <ClassifierModelPanel settings={settings} onUpdate={onUpdate} />
    </div>
  );
}

function ClassifierModelPanel({ settings, onUpdate }: { settings: AppSettings; onUpdate: (key: string, value: unknown) => void }) {
  const [catalog, setCatalog] = useState<import('@/api/backend').ClassifierCatalog | null>(null);
  const [status, setStatus] = useState<import('@/api/backend').ClassifierStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const load = async () => {
    try {
      setError('');
      const [nextCatalog, nextStatus] = await Promise.all([getClassifierCatalog(), getClassifierStatus()]);
      setCatalog(nextCatalog);
      setStatus(nextStatus);
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法获取模型信息');
    }
  };
  useEffect(() => { void load(); }, [settings.updates.channel, settings.updates.mirror]);
  const packageInfo = catalog?.package || catalog;
  const platformPackage = packageInfo?.download_url ? packageInfo : catalog?.platforms?.windows?.x64 || null;
  const version = String(packageInfo?.version || packageInfo?.latest_version || catalog?.version || catalog?.latest_version || '');
  const formatBytes = (value: unknown) => {
    const bytes = Number(value || 0);
    if (!Number.isFinite(bytes) || bytes <= 0) return '大小未知';
    const units = ['B', 'KB', 'MB', 'GB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
  };
  const install = async () => {
    if (!platformPackage?.download_url) return;
    setLoading(true);
    try {
      const source = platformPackage;
      setStatus(await startClassifierInstall({ ...source, version, download_url: source.download_url || catalog?.download_url }));
      toast.success('已开始安装图片分类模型', { description: '可以留在此页面查看下载进度。' });
    } catch (e) {
      toast.danger('模型安装失败', { description: e instanceof Error ? e.message : '请稍后重试', timeout: 0 });
    } finally { setLoading(false); }
  };
  const chooseDirectory = async () => {
    const picked = await pickClassifierDirectory();
    if (picked?.path) {
      onUpdate('classifier.directory', picked.path);
      await load();
    }
  };
  const installActive = status?.download.phase === 'queued' || status?.download.phase === 'downloading' || status?.download.phase === 'installing';
  useEffect(() => {
    if (!installActive) return undefined;
    const timer = window.setInterval(() => { void getClassifierStatus().then(setStatus).catch(() => undefined); }, 500);
    return () => window.clearInterval(timer);
  }, [installActive]);
  return (
    <Card className="space-y-4 p-4">
      <Section title="图片分类模型" icon={Sparkles} description="模型下载、安装和更新会跟随当前更新渠道与下载镜像。">
        <Row label="自动为新收藏添加智能标签" description="默认关闭。启用后，仅对新收藏尝试分类；模型未安装或分类失败不会阻止收藏。">
          <Switch aria-label="自动为新收藏添加智能标签" isSelected={settings.classifier?.auto_tag_favorites === true} onChange={(value) => onUpdate('classifier.auto_tag_favorites', value)}>
            <Switch.Control><Switch.Thumb /></Switch.Control>
          </Switch>
        </Row>
        <div className="rounded-lg bg-surface-secondary p-3 text-sm">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><div className="font-medium">{status?.installed ? `已安装 v${status.version}` : '尚未安装模型'}</div>{status?.installed ? <Chip size="sm" color="success" variant="soft">可用</Chip> : <Chip size="sm" color="warning" variant="soft">未安装</Chip>}</div>
              <div className="mt-1 truncate text-xs text-muted" title={status?.directory || settings.classifier?.directory || '默认数据目录'}>位置：{status?.directory || settings.classifier?.directory || '默认数据目录'}</div>
              <div className="mt-1 text-xs text-muted">渠道：{settings.updates.channel} · 镜像：{settings.updates.mirror || '直接连接'}</div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" variant="secondary" onPress={() => void chooseDirectory()} isDisabled={installActive}>选择安装位置</Button>
              <Button size="sm" variant="secondary" onPress={() => void load()} isPending={loading || !catalog}>
                {({ isPending }) => <>{isPending ? <Spinner color="current" size="sm" /> : <RefreshCw size={14} />}{isPending ? '检查中' : '检查模型'}</>}
              </Button>
            </div>
          </div>
          {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          {catalog && <div className="mt-3 flex flex-wrap items-center gap-2"><Chip size="sm" variant="soft">最新 v{version || '—'}</Chip><Chip size="sm" variant="soft">解压后 {formatBytes(platformPackage?.size_bytes)}</Chip><Button size="sm" onPress={() => void install()} isDisabled={loading || installActive || !version || !platformPackage?.download_url}><Download size={14} />{status?.installed ? '安装/更新模型' : '安装模型'}</Button>{catalog.release_notes_url && <Button size="sm" variant="ghost" onPress={() => void openUrl(catalog.release_notes_url!)}><ExternalLink size={14} />查看发布页面</Button>}</div>}
          {status?.download && status.download.phase !== 'idle' && <div className="mt-3 space-y-2 rounded-lg bg-surface-secondary p-3"><div className="flex items-center justify-between gap-2 text-sm"><span>{status.download.phase === 'queued' ? '等待开始' : status.download.phase === 'downloading' ? '正在下载模型' : status.download.phase === 'installing' ? '正在安装模型' : status.download.phase === 'installed' ? '模型安装完成' : '模型安装失败'}</span><span>{Math.round(status.download.progress || 0)}%</span></div><ProgressBar aria-label="模型安装进度" value={status.download.progress || 0} isIndeterminate={status.download.phase === 'queued' || (status.download.phase === 'downloading' && !(status.download.progress || 0))}><ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track></ProgressBar>{status.download.error && <p className="text-xs text-danger">{status.download.error}</p>}</div>}
          <p className="mt-3 text-xs leading-relaxed text-muted">模型大小为解压后占用空间，仅用于估算磁盘占用。模型版本和下载地址由远程清单提供，受渠道和下载镜像影响。启用自动标签前请先安装模型。智能标签可在收藏编辑中移除，但不能在标签管理中删除或重命名。</p>
        </div>
      </Section>
    </Card>
  );
}

function AboutPanel() {
  const navigate = useNavigate();
  const versionClickCount = useRef(0);
  const versionClickTimer = useRef<number | null>(null);
  const [app, setApp] = useState<import('@/api/backend').AppInfo | null>(null);
  const [build, setBuild] = useState<import('@/api/backend').BuildInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getAppInfo(), getBuildInfo()])
      .then(([a, b]) => {
        if (cancelled) return;
        setApp(a);
        setBuild(b);
      })
      .catch((e) => console.error('AboutPanel load failed', e));
    return () => { cancelled = true; };
  }, []);

  const handleOpenUrl = (url: string) => {
    openUrl(url);
  };

  const formatBuildTime = (iso: string) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
  };

  const displayVersion = build ? `v${build.version}` : 'v2.0.0';
  const displayType = build ? (build.source_run ? '源码运行' : build.build_type) : '—';
  const displayBuildTime = build ? formatBuildTime(build.build_time) : '—';
  const displayCommit = build?.git_commit || '—';
  const handleVersionClick = () => {
    versionClickCount.current += 1;
    if (versionClickTimer.current !== null) window.clearTimeout(versionClickTimer.current);
    if (versionClickCount.current >= 5) {
      versionClickCount.current = 0;
      navigate('/debug');
      return;
    }
    versionClickTimer.current = window.setTimeout(() => {
      versionClickCount.current = 0;
    }, 3000);
  };
  const displayBuiltBy = build?.built_by || '—';

  return (
    <div className="space-y-4">
      <Card className="p-6 text-center">
        <div className="mb-2 flex justify-center">
          <LoadingImage src="./logo.png" alt="小树壁纸" className="h-16 w-16 rounded-xl object-cover" />
        </div>
        <div className="text-2xl font-bold">小树壁纸 Next</div>
        <button
          type="button"
          className="select-none rounded text-muted transition-colors hover:bg-surface-tertiary hover:text-foreground"
          onClick={handleVersionClick}
        >
          {displayVersion}
        </button>
        <Separator className="my-4" />
        <p className="text-sm text-muted">
          一款桌面壁纸管理应用，支持多种壁纸来源、AI 生成、自动更换、收藏管理等功能。
        </p>
      </Card>

      <Card className="space-y-3 p-4">
        <h3 className="text-sm font-semibold text-muted">版本信息</h3>
        <div className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div className="flex justify-between gap-2">
            <span className="text-muted">版本号</span>
            <span className="font-mono">{displayVersion}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted">构建类型</span>
            <span className="font-mono">{displayType}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted">构建时间</span>
            <span className="font-mono">{displayBuildTime}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted">Git Commit</span>
            <span className="font-mono">{displayCommit}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted">构建方式</span>
            <span className="font-mono">{displayBuiltBy}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted">包名</span>
            <span className="font-mono">{app?.package_name || '—'}</span>
          </div>
        </div>
        {build?.source_run && (
          <p className="text-xs text-muted">
            当前为源码运行模式，上述版本号、提交哈希、构建时间等元数据由后端自动合成，仅供本地调试参考。
          </p>
        )}
      </Card>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-muted">HeroUI 组件自检</h3>
          <p className="text-xs text-muted">按钮正常渲染即表示组件库样式已加载。</p>
        </div>
        <Button
          id="heroui-smoke-test"
          size="sm"
          variant="tertiary"
          onPress={() => toast.success('HeroUI 组件渲染正常', { timeout: 2000 })}
        >
          HeroUI 运行正常
        </Button>
      </Card>

      <Accordion variant="surface">
        <Accordion.Item id="sponsors">
          <Accordion.Heading>
            <Accordion.Trigger>
              <Heart size={16} className="text-danger shrink-0" />
              <span>赞助</span>
              <Accordion.Indicator>
                <ChevronDown size={16} />
              </Accordion.Indicator>
            </Accordion.Trigger>
          </Accordion.Heading>
          <Accordion.Panel>
            <Accordion.Body>
              <div className="space-y-3 text-sm text-muted">
                <p>感谢以下支持者对小树壁纸的赞助与支持：</p>
                <Table variant="secondary">
                  <Table.ScrollContainer>
                    <Table.Content aria-label="赞助者名单">
                      <Table.Header>
                        <Table.Column isRowHeader>赞助者</Table.Column>
                        <Table.Column>金额</Table.Column>
                      </Table.Header>
                      <Table.Body>
                        <Table.Row>
                          <Table.Cell className="font-medium">炫饭的芙芙</Table.Cell>
                          <Table.Cell className="text-danger font-medium">520￥ 👑</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>*匿名赞助*</Table.Cell>
                          <Table.Cell>66￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>Giampaolo-zzp</Table.Cell>
                          <Table.Cell>50￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>Kyle</Table.Cell>
                          <Table.Cell>30￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>昊阳（漩涡7人）</Table.Cell>
                          <Table.Cell>8.88￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>蔡亩</Table.Cell>
                          <Table.Cell>6￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>小苗</Table.Cell>
                          <Table.Cell>6￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>Zero</Table.Cell>
                          <Table.Cell>6￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>遮天s忏悔</Table.Cell>
                          <Table.Cell>5.91￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>青山如岱</Table.Cell>
                          <Table.Cell>5￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>LYC(luis)</Table.Cell>
                          <Table.Cell>1￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>Cu_32767</Table.Cell>
                          <Table.Cell>0.91￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>wzr</Table.Cell>
                          <Table.Cell>0.01￥</Table.Cell>
                        </Table.Row>
                        <Table.Row>
                          <Table.Cell>Furuya</Table.Cell>
                          <Table.Cell>0.01￥</Table.Cell>
                        </Table.Row>
                      </Table.Body>
                    </Table.Content>
                  </Table.ScrollContainer>
                </Table>
                <p>您的支持是我们持续改进的动力。</p>
              </div>
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item id="acknowledgements">
          <Accordion.Heading>
            <Accordion.Trigger>
              <Shield size={16} className="text-primary shrink-0" />
              <span>鸣谢</span>
              <Accordion.Indicator>
                <ChevronDown size={16} />
              </Accordion.Indicator>
            </Accordion.Trigger>
          </Accordion.Heading>
          <Accordion.Panel>
            <Accordion.Body>
              <div className="space-y-3 text-sm text-muted">
                <p>小树壁纸的开发离不开以下优秀开源项目与服务的支持：</p>
                <ul className="list-disc space-y-1 pl-5">
                  <li>壁纸源服务：小树壁纸资源中心</li>
                  <li>壁纸源市场：IntelliMarkets</li>
                  <li>搜索服务：百度图片</li>
                  <li>AI 图片生成：各 AI 提供商</li>
                  <li>UI 组件库：HeroUI</li>
                  <li>图标库：Lucide</li>
                </ul>
              </div>
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item id="dependencies">
          <Accordion.Heading>
            <Accordion.Trigger>
              <Package size={16} className="text-accent shrink-0" />
              <span>依赖说明</span>
              <Accordion.Indicator>
                <ChevronDown size={16} />
              </Accordion.Indicator>
            </Accordion.Trigger>
          </Accordion.Heading>
          <Accordion.Panel>
            <Accordion.Body>
              <div className="space-y-4 text-sm text-muted">
                <p>感谢以下开源项目及其贡献者为本项目提供支持。这里仅列出本项目直接使用的运行时依赖及其许可证信息：</p>

                <div className="space-y-2">
                  <p className="font-medium text-foreground">前端</p>
                  <div className="grid grid-cols-2 gap-2">
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">@heroui/react (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">@heroui/styles (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">@tailwindcss/vite (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">lucide-react (ISC)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">react (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">react-dom (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">react-markdown (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">remark-gfm (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">tailwindcss (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">wouter (Unlicense)</span>
                  </div>
                </div>

                <Separator />

                <div className="space-y-2">
                  <p className="font-medium text-foreground">后端</p>
                  <div className="grid grid-cols-2 gap-2">
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">aiohttp (Apache-2.0)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">certifi (MPL-2.0)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">cryptography (Apache-2.0 / BSD-3-Clause)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">fastapi (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">fonttools (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">loguru (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">lumiview (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">pillow (HPND)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">platformdirs (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">psutil (BSD-3-Clause)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">pycaw (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">pyperclip (BSD-3-Clause)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">pystray (LGPL-3.0)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">pywin32 (PSF-2.0)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">PyYAML (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">requests (Apache-2.0)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">rtoml (MIT)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">uvicorn (BSD-3-Clause)</span>
                    <span className="rounded-md bg-surface-tertiary px-2 py-1 text-center text-xs">windows-toasts (MIT)</span>
                  </div>
                </div>
              </div>
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item id="copyright">
          <Accordion.Heading>
            <Accordion.Trigger>
              <Copyright size={16} className="text-muted shrink-0" />
              <span>版权说明</span>
              <Accordion.Indicator>
                <ChevronDown size={16} />
              </Accordion.Indicator>
            </Accordion.Trigger>
          </Accordion.Heading>
          <Accordion.Panel>
            <Accordion.Body>
              <div className="space-y-3 text-sm text-muted">
                <p>Copyright 2026 Little Tree Studio. 保留所有权利。</p>
                <Separator />
                <p>本软件按"原样"提供，不提供任何明示或暗示的担保。</p>
                <div className="space-y-1 rounded-md bg-surface-tertiary p-3">
                  <p className="font-medium text-foreground">第三方数据声明</p>
                  <ul className="list-disc space-y-1 pl-5">
                    <li>部分壁纸源由小树壁纸资源中心、IntelliMarkets-壁纸源市场提供</li>
                    <li>部分搜索功能由百度图片提供</li>
                    <li>生成功能由对应 AI 提供商提供</li>
                    <li>壁纸源的数据由对应壁纸源负责</li>
                  </ul>
                </div>
                <p>
                  更多详见
                  <Link
                    className="ml-1 inline-flex items-center gap-0.5"
                    onPress={() => handleOpenUrl('https://docs.zsxiaoshu.cn/terms/wallpaper/user_agreement/')}
                  >
                    小树壁纸用户协议
                    <ExternalLink size={12} />
                  </Link>
                </p>
                <p className="text-xs">
                  当您使用本软件时，即表示您接受小树壁纸用户协议及第三方数据提供方条款。
                </p>
              </div>
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item id="third-party">
          <Accordion.Heading>
            <Accordion.Trigger>
              <FileText size={16} className="text-success shrink-0" />
              <span>第三方数据提供商条款</span>
              <Accordion.Indicator>
                <ChevronDown size={16} />
              </Accordion.Indicator>
            </Accordion.Trigger>
          </Accordion.Heading>
          <Accordion.Panel>
            <Accordion.Body>
              <div className="space-y-3 text-sm text-muted">
                <div className="space-y-2">
                  <p className="font-medium text-foreground">IntelliMarkets</p>
                  <p className="text-xs">
                    壁纸源市场服务条款：
                    <Link
                      className="ml-1 inline-flex items-center gap-0.5 break-all"
                      onPress={() => handleOpenUrl('https://github.com/SRInternet-Studio/Wallpaper-generator/blob/NEXT-PREVIEW/DISCLAIMER.md')}
                    >
                      https://github.com/SRInternet-Studio/Wallpaper-generator/blob/NEXT-PREVIEW/DISCLAIMER.md
                      <ExternalLink size={12} />
                    </Link>
                  </p>
                </div>
                <Separator />
                <div className="space-y-2">
                  <p className="font-medium text-foreground">小树壁纸用户协议</p>
                  <p className="text-xs">
                    <Link
                      className="inline-flex items-center gap-0.5 break-all"
                      onPress={() => handleOpenUrl('https://docs.zsxiaoshu.cn/terms/wallpaper/user_agreement/')}
                    >
                      https://docs.zsxiaoshu.cn/terms/wallpaper/user_agreement/
                      <ExternalLink size={12} />
                    </Link>
                  </p>
                </div>
                <p className="text-xs text-muted">
                  当您使用本软件时，即表示您接受小树壁纸用户协议及第三方数据提供方条款。
                </p>
              </div>
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </div>
  );
}

function PanelHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div>
      <h2 className="text-base font-semibold">{title}</h2>
      {description && <p className="text-xs text-muted">{description}</p>}
    </div>
  );
}

function Section({ title, description, icon: Icon, children }: {
  title: string;
  description?: string;
  icon?: ElementType;
  children: ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        {Icon && <Icon size={15} className="mt-[3px] shrink-0 text-muted" />}
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}

function Row({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(200px,auto)] sm:items-center">
      <div className="min-w-0">
        <span className="block text-sm text-wrap-pretty">{label}</span>
        {description && <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>}
      </div>
      <div className="min-w-0 sm:text-right">{children}</div>
    </div>
  );
}
