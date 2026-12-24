import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Chip,
  Modal,
  Radio,
  RadioGroup,
  Spinner,
  Switch,
  ToggleButton,
  toast,
} from '@heroui/react';
import {
  AlignCenter,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  Maximize,
  Minimize,
  Monitor,
  MonitorCog,
  MoveHorizontal,
  PanelsTopLeft,
  RotateCcw,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import {
  applyWallpaperPlanWithProgress,
  getWallpaperOptions,
  localPreviewUrl,
  removeVirtualDesktopWallpaper,
  selectLocalImage,
  setVirtualDesktopWallpapersEnabled,
  type VirtualDesktopOptions,
  type WallpaperMonitor,
  type WallpaperOptions,
  type WallpaperPlan,
  type WallpaperPositionId,
  type WallpaperSourceInput,
  type WallpaperTargetMode,
} from '@/api/backend';
import LoadingImage from '@/components/LoadingImage';
import type { WallpaperSetOutcome, WallpaperSetRequest } from './context';

interface WallpaperSetterModalProps {
  request: WallpaperSetRequest | null;
  onFinish: (outcome: WallpaperSetOutcome) => void;
}

const TARGET_OPTIONS: {
  id: WallpaperTargetMode;
  label: string;
  description: string;
  icon: LucideIcon;
}[] = [
  {
    id: 'global',
    label: '全局',
    description: '所有显示器使用同一张图片',
    icon: Monitor,
  },
  {
    id: 'virtual',
    label: '虚拟屏幕',
    description: '将图片设为当前桌面壁纸并横跨所有显示器',
    icon: PanelsTopLeft,
  },
  {
    id: 'independent',
    label: '独立显示器',
    description: '为每台显示器单独选择图片',
    icon: MonitorCog,
  },
];

const POSITION_ICONS: Record<WallpaperPositionId, LucideIcon> = {
  fill: Maximize,
  fit: Minimize,
  stretch: MoveHorizontal,
  tile: Grid3X3,
  center: AlignCenter,
  span: PanelsTopLeft,
};

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function displayPreview(source: WallpaperSourceInput, fallback = ''): string {
  if (source.local_path) return localPreviewUrl(source.local_path, 720);
  return source.url || fallback;
}

function monitorLabel(monitor: WallpaperMonitor, index: number): string {
  return monitor.name || `显示器 ${index + 1}`;
}

interface MonitorCanvasProps {
  monitors: WallpaperMonitor[];
  target: WallpaperTargetMode;
  position: WallpaperPositionId;
  source: WallpaperSourceInput;
  fallbackPreview: string;
  overrides: Record<string, WallpaperSourceInput>;
  onChangeMonitor?: (monitor: WallpaperMonitor) => void;
  onResetMonitor?: (monitor: WallpaperMonitor) => void;
  busy?: boolean;
}

function MonitorCanvas({
  monitors,
  target,
  position,
  source,
  fallbackPreview,
  overrides,
  onChangeMonitor,
  onResetMonitor,
  busy,
}: MonitorCanvasProps) {
  const layout = useMemo(() => {
    if (!monitors.length) return null;
    const minX = Math.min(...monitors.map((monitor) => monitor.left));
    const minY = Math.min(...monitors.map((monitor) => monitor.top));
    const maxX = Math.max(...monitors.map((monitor) => monitor.left + monitor.width));
    const maxY = Math.max(...monitors.map((monitor) => monitor.top + monitor.height));
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const scale = Math.min(640 / width, 210 / height, 0.32);
    return {
      minX,
      minY,
      width: Math.max(240, width * scale),
      height: Math.max(140, height * scale),
      scale,
    };
  }, [monitors]);

  if (!layout) return null;

  return (
    <div className="relative mx-auto w-fit max-w-full overflow-visible">
      <div
        className={`relative ${target === 'virtual' ? 'rounded-2xl border border-dashed border-accent/60 p-2' : ''}`}
        style={{ width: layout.width, height: layout.height }}
      >
        {monitors.map((monitor, index) => {
          const override = overrides[monitor.id];
          const preview = displayPreview(override ?? source, fallbackPreview);
          const imageFit = target === 'virtual'
            ? 'object-cover'
            : position === 'fit'
              ? 'object-contain bg-black/25'
              : position === 'stretch'
                ? 'object-fill'
                : position === 'center'
                  ? 'object-none object-center bg-black/25'
                  : 'object-cover';
          const left = (monitor.left - layout.minX) * layout.scale;
          const top = (monitor.top - layout.minY) * layout.scale;
          const width = Math.max(48, monitor.width * layout.scale);
          const height = Math.max(34, monitor.height * layout.scale);
          return (
            <div
              key={monitor.id}
              className="absolute p-[3px]"
              style={{ left, top, width, height }}
            >
              <div className="group relative h-full w-full overflow-hidden rounded-xl border border-border bg-default shadow-sm">
                {preview && target !== 'virtual' && position === 'tile' ? (
                  <div
                    role="img"
                    aria-label={`${monitorLabel(monitor, index)} 预览`}
                    className="h-full w-full bg-black/25"
                    style={{ backgroundImage: `url("${preview.replace(/"/g, '\\"')}")`, backgroundRepeat: 'repeat' }}
                  />
                ) : preview ? (
                  <LoadingImage
                    src={preview}
                    alt={`${monitorLabel(monitor, index)} 预览`}
                    className={`h-full w-full ${imageFit}`}
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-muted">
                    <ImageIcon size={18} />
                  </div>
                )}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-2 pt-5">
                  <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-white">
                    <Monitor size={11} className="shrink-0" />
                    <span className="truncate">{monitorLabel(monitor, index)}</span>
                    {monitor.is_primary && (
                      <span className="shrink-0 rounded-full bg-white/20 px-1.5 py-0.5 text-[9px] leading-none">主屏</span>
                    )}
                  </div>
                  <div className="truncate text-[10px] leading-4 text-white/65">
                    {monitor.width} × {monitor.height}
                  </div>
                </div>
                {target === 'independent' && onChangeMonitor && (
                  <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                    {override && onResetMonitor && (
                      <Button
                        isIconOnly
                        size="sm"
                        variant="secondary"
                        className="size-6 min-w-6 bg-black/45 text-white backdrop-blur-sm"
                        isDisabled={busy}
                        onPress={() => onResetMonitor(monitor)}
                        aria-label={`还原${monitorLabel(monitor, index)}的图片`}
                      >
                        <RotateCcw size={11} />
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-6 min-w-0 gap-1 bg-black/45 px-1.5 text-[10px] text-white backdrop-blur-sm"
                      isDisabled={busy}
                      onPress={() => onChangeMonitor(monitor)}
                    >
                      更换
                    </Button>
                  </div>
                )}
                {target === 'virtual' && index === 0 && (
                  <div className="absolute inset-x-0 top-2 flex justify-center">
                    <span className="rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                      跨屏显示
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function WallpaperPreview({ request }: { request: WallpaperSetRequest }) {
  const source = displayPreview(request, request.preview_url || '');
  const title = request.title || (request.local_path ? basename(request.local_path) : request.filename) || '当前图片';
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-default">
        {source ? (
          <LoadingImage src={source} alt={title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-muted">
            <ImageIcon size={26} />
            <span className="text-xs">暂无预览</span>
          </div>
        )}
        <div className="absolute left-2 top-2">
          <Chip size="sm" variant="soft" className="bg-black/45 text-white backdrop-blur-sm">
            待设置图片
          </Chip>
        </div>
      </div>
      <div className="space-y-1 p-3">
        <p className="truncate text-sm font-medium" title={title}>{title}</p>
        <p className="text-xs text-muted">
          {request.local_path ? '本地图片' : '在线图片'}
          {request.url && !request.local_path ? ' · 应用时自动下载' : ''}
        </p>
      </div>
    </div>
  );
}

export default function WallpaperSetterModal({ request, onFinish }: WallpaperSetterModalProps) {
  const [snapshot, setSnapshot] = useState<WallpaperSetRequest | null>(request);
  const [options, setOptions] = useState<WallpaperOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [target, setTarget] = useState<WallpaperTargetMode>('global');
  const [position, setPosition] = useState<WallpaperPositionId>('fill');
  const [overrides, setOverrides] = useState<Record<string, WallpaperSourceInput>>({});
  const [applying, setApplying] = useState(false);
  const [picking, setPicking] = useState(false);
  const [applyError, setApplyError] = useState('');
  const [virtualDesktops, setVirtualDesktops] = useState<VirtualDesktopOptions | null>(null);
  const [virtualBusy, setVirtualBusy] = useState<string | null>(null);
  const [virtualError, setVirtualError] = useState('');

  useEffect(() => {
    if (!request) return;
    setSnapshot(request);
    setOptions(null);
    setLoadError('');
    setLoading(true);
    setApplying(false);
    setPicking(false);
    setApplyError('');
    setVirtualDesktops(null);
    setVirtualBusy(null);
    setVirtualError('');
    setTarget('global');
    setPosition('fill');
    setOverrides({});
    let cancelled = false;
    getWallpaperOptions()
      .then((next) => {
        if (cancelled) return;
        setOptions(next);
        setVirtualDesktops(next.virtual_desktops ?? null);
        const initialPosition = next.position && next.position !== 'span' && next.positions.some((item) => item.id === next.position)
          ? next.position
          : 'fill';
        setPosition(initialPosition);
        if (!next.per_monitor) setTarget('global');
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : '无法读取显示器信息');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [request]);

  const monitors = options?.monitors ?? [];
  const positions = options?.positions ?? [];
  const isIndependent = target === 'independent';
  const isVirtual = target === 'virtual';
  const source = snapshot ?? request;

  const selectedTarget = TARGET_OPTIONS.find((option) => option.id === target) ?? TARGET_OPTIONS[0];

  const handleClose = useCallback((outcome: WallpaperSetOutcome) => {
    if (applying) return;
    onFinish(outcome);
  }, [applying, onFinish]);

  const handleOpenChange = (open: boolean) => {
    if (!open) handleClose({ applied: false });
  };

  const title = source?.title || (source?.local_path ? basename(source.local_path) : source?.filename) || '这张图片';

  const buildPlan = useCallback((): WallpaperPlan | null => {
    if (!source) return null;
    const assignments = isIndependent
      ? Object.fromEntries(monitors.map((monitor) => [monitor.id, overrides[monitor.id] ?? source]))
      : undefined;
    return {
      target,
      position: isVirtual ? 'span' : position,
      source,
      assignments,
      title,
    };
  }, [source, isIndependent, monitors, overrides, target, isVirtual, position, title]);

  const handlePickMonitorImage = async (monitor: WallpaperMonitor) => {
    if (picking) return;
    setPicking(true);
    try {
      const path = await selectLocalImage();
      if (!path) return;
      setOverrides((current) => ({
        ...current,
        [monitor.id]: {
          local_path: path,
          filename: basename(path),
        },
      }));
      setTarget('independent');
    } catch (error) {
      toast.danger('选择图片失败', {
        description: error instanceof Error ? error.message : '请稍后重试',
        timeout: 0,
      });
    } finally {
      setPicking(false);
    }
  };

  const handleApply = async () => {
    const plan = buildPlan();
    if (!plan || applying) return;
    setApplying(true);
    setApplyError('');
    try {
      const result = await applyWallpaperPlanWithProgress(plan, {
        virtualDesktopIndex: virtualDesktops?.enabled && virtualDesktops.current !== null
          ? virtualDesktops.current
          : null,
      });
      if (result.cancelled) return;
      if (!result.success) {
        setApplyError(result.error || '设置壁纸失败，请稍后重试');
        return;
      }
      if (result.virtual_desktops) setVirtualDesktops(result.virtual_desktops);
      onFinish({ applied: true, path: result.path });
    } catch (error) {
      setApplyError(error instanceof Error ? error.message : '设置壁纸失败，请稍后重试');
    } finally {
      setApplying(false);
    }
  };

  const handleToggleVirtualDesktops = async (enabled: boolean) => {
    if (virtualBusy) return;
    setVirtualBusy('toggle');
    setVirtualError('');
    try {
      setVirtualDesktops(await setVirtualDesktopWallpapersEnabled(enabled));
    } catch (error) {
      setVirtualError(error instanceof Error ? error.message : '切换虚拟桌面壁纸失败');
    } finally {
      setVirtualBusy(null);
    }
  };

  const handleRemoveVirtualDesktop = async (index: number) => {
    if (virtualBusy) return;
    setVirtualBusy(`remove-${index}`);
    setVirtualError('');
    try {
      setVirtualDesktops(await removeVirtualDesktopWallpaper(index));
    } catch (error) {
      setVirtualError(error instanceof Error ? error.message : '清除虚拟桌面壁纸失败');
    } finally {
      setVirtualBusy(null);
    }
  };

  return (
    <Modal.Backdrop
      isOpen={Boolean(request)}
      onOpenChange={handleOpenChange}
      isDismissable={!applying}
      isKeyboardDismissDisabled={applying}
    >
      <Modal.Container size="lg">
        <Modal.Dialog className="sm:max-w-3xl">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
              <MonitorCog size={20} />
            </Modal.Icon>
            <Modal.Heading>设置桌面壁纸</Modal.Heading>
            <p className="text-sm text-muted">
              选择应用范围、显示器与填充方式，设置后立即生效。
            </p>
          </Modal.Header>
          <Modal.Body className="max-h-[min(66vh,620px)] space-y-5">
            {loading ? (
              <div className="flex min-h-56 flex-col items-center justify-center gap-3 text-muted">
                <Spinner color="current" />
                <p className="text-sm">正在读取显示器布局…</p>
              </div>
            ) : loadError ? (
              <div className="rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
                无法读取显示器信息：{loadError}
              </div>
            ) : source ? (
              <>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,220px)_1fr]">
                  <WallpaperPreview request={source} />
                  <div className="flex min-w-0 flex-col gap-3">
                    <div>
                      <p className="text-sm font-medium">应用范围</p>
                      <p className="mt-0.5 text-xs text-muted">{selectedTarget.description}</p>
                    </div>
                    <RadioGroup
                      value={target}
                      onChange={(next) => setTarget(String(next) as WallpaperTargetMode)}
                      orientation="horizontal"
                      className="flex flex-wrap gap-x-5 gap-y-2"
                      aria-label="壁纸应用范围"
                    >
                      {TARGET_OPTIONS.filter((option) => (
                        option.id !== 'independent' || options?.per_monitor
                      )).filter((option) => (
                        option.id !== 'virtual' || options?.virtual_screen
                      )).map((option) => {
                        const Icon = option.icon;
                        return (
                          <Radio key={option.id} value={option.id}>
                            <Radio.Control><Radio.Indicator /></Radio.Control>
                            <Radio.Content>
                              <span className="inline-flex items-center gap-1.5 text-sm">
                                <Icon size={14} />
                                {option.label}
                              </span>
                            </Radio.Content>
                          </Radio>
                        );
                      })}
                    </RadioGroup>
                    {!options?.supported && (
                      <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs leading-5 text-warning">
                        当前系统仅支持全局壁纸，将使用系统默认的填充方式。
                      </p>
                    )}
                    {options?.supported && isIndependent && (
                      <p className="rounded-lg bg-accent/5 px-3 py-2 text-xs leading-5 text-muted">
                        点击显示器右上角的「更换」为它选择图片；未更换的显示器继续使用当前图片。
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_252px]">
                  <div className="rounded-2xl border border-border bg-surface p-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium">显示器布局</p>
                        <p className="mt-0.5 text-xs text-muted">
                          {target === 'virtual'
                            ? '作为当前桌面壁纸，一张图片横跨整个虚拟屏幕'
                            : target === 'independent'
                              ? '为每台显示器分别应用图片'
                              : '所有显示器共享同一张图片'}
                        </p>
                      </div>
                      <Chip size="sm" variant="soft">{monitors.length} 台显示器</Chip>
                    </div>
                    {monitors.length <= 1 ? (
                      <div className="flex items-center gap-3">
                        <div className="h-24 w-36 shrink-0 overflow-hidden rounded-xl border border-border bg-default">
                          {displayPreview(source, source.preview_url || '') ? (
                            <LoadingImage
                              src={displayPreview(source, source.preview_url || '')}
                              alt="显示器预览"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-muted">
                              <Monitor size={18} />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <p className="flex items-center gap-1.5 text-sm font-medium">
                            {monitors[0]?.name || '显示器 1'}
                            {monitors[0]?.is_primary && (
                              <span className="rounded-full bg-default px-1.5 py-0.5 text-[9px] leading-none text-muted">主屏</span>
                            )}
                          </p>
                          <p className="text-xs text-muted">
                            {monitors[0] ? `${monitors[0].width} × ${monitors[0].height}` : '当前显示器'}
                          </p>
                          <p className="text-[11px] leading-4 text-muted">
                            {isVirtual ? '跨区填充会覆盖整个屏幕' : '壁纸将应用到当前显示器'}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="overflow-x-auto pb-1">
                        <MonitorCanvas
                          monitors={monitors}
                          target={target}
                          position={position}
                          source={source}
                          fallbackPreview={source.preview_url || ''}
                          overrides={overrides}
                          onChangeMonitor={isIndependent ? handlePickMonitorImage : undefined}
                          onResetMonitor={isIndependent ? (monitor) => setOverrides((current) => {
                            const next = { ...current };
                            delete next[monitor.id];
                            return next;
                          }) : undefined}
                          busy={picking || applying}
                        />
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-border bg-surface p-4">
                    {isVirtual ? (
                      <div className="flex h-full flex-col gap-2">
                        <p className="text-sm font-medium">跨屏填充</p>
                        <p className="text-xs leading-5 text-muted">
                          虚拟屏幕会把选中的图片设为当前桌面壁纸，并以「跨区」方式连续覆盖所有显示器。
                        </p>
                        <div className="mt-1 flex items-center gap-2 rounded-xl bg-accent/8 px-3 py-2.5 text-xs text-muted">
                          <PanelsTopLeft size={15} className="shrink-0 text-accent" />
                          图片比例与总分辨率不一致时可能会被裁剪。
                        </div>
                      </div>
                    ) : (
                      <div className="flex h-full flex-col gap-3">
                        <div>
                          <p className="text-sm font-medium">填充方式</p>
                          <p className="mt-0.5 text-xs leading-5 text-muted">
                            {positions.find((item) => item.id === position)?.description || '选择图片在屏幕上的显示方式'}
                          </p>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {positions.filter((item) => item.id !== 'span').map((item) => {
                            const Icon = POSITION_ICONS[item.id] ?? Maximize;
                            return (
                              <ToggleButton
                                key={item.id}
                                isSelected={position === item.id}
                                onChange={() => setPosition(item.id)}
                                className="h-10 justify-center rounded-lg px-1.5"
                              >
                                <span className="flex items-center gap-1">
                                  <Icon size={14} />
                                  <span className="text-xs font-medium">{item.label}</span>
                                </span>
                              </ToggleButton>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {virtualDesktops && (virtualDesktops.available || options?.platform === 'windows') && (() => {
                  const currentDesktop = virtualDesktops.current !== null
                    ? virtualDesktops.desktops.find((desktop) => desktop.index === virtualDesktops.current)
                    : undefined;
                  return (
                    <div className="rounded-2xl border border-border bg-surface p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-default text-muted">
                            <Layers size={16} />
                          </div>
                          <div>
                            <p className="text-sm font-medium">虚拟桌面</p>
                            <p className="mt-0.5 text-xs leading-5 text-muted">
                              直接为当前 Windows 虚拟桌面保存壁纸，切换桌面时自动恢复。
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {virtualDesktops.current !== null && (
                            <Chip size="sm" variant="soft">当前：桌面 {virtualDesktops.current + 1}</Chip>
                          )}
                          <Switch
                            aria-label="启用虚拟桌面壁纸"
                            isSelected={virtualDesktops.enabled}
                            onChange={(enabled) => void handleToggleVirtualDesktops(enabled)}
                            isDisabled={!virtualDesktops.available || virtualBusy !== null}
                          >
                            <Switch.Control><Switch.Thumb /></Switch.Control>
                          </Switch>
                        </div>
                      </div>

                      {!virtualDesktops.available ? (
                        <p className="mt-3 rounded-xl border border-warning/25 bg-warning/5 px-3 py-2 text-xs leading-5 text-warning">
                          {virtualDesktops.error || '当前系统不支持虚拟桌面壁纸'}
                        </p>
                      ) : (
                        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-surface-secondary px-3 py-2.5">
                          <span className="text-xs text-muted">
                            已配置 <span className="font-medium text-foreground">{virtualDesktops.configured_count}</span> 个桌面
                          </span>
                          {currentDesktop?.configured ? (
                            <>
                              <span className="min-w-0 truncate text-xs text-success" title={currentDesktop.title}>
                                当前桌面已保存：{currentDesktop.title || '壁纸'}
                              </span>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 min-w-0 px-2 text-[10px] text-muted"
                                isDisabled={virtualBusy !== null}
                                isPending={virtualBusy === `remove-${currentDesktop.index}`}
                                onPress={() => void handleRemoveVirtualDesktop(currentDesktop.index)}
                              >
                                <Trash2 size={11} /> 清除
                              </Button>
                            </>
                          ) : (
                            <span className="text-xs text-muted">当前桌面尚未保存壁纸</span>
                          )}
                          <span className="w-full text-[11px] leading-5 text-muted">
                            开启后，点击「设为壁纸」会把当前方案直接保存到所在虚拟桌面；切换到其他桌面时自动恢复对应壁纸。
                          </span>
                        </div>
                      )}
                      {virtualError && <p className="mt-2 text-xs text-danger">{virtualError}</p>}
                    </div>
                  );
                })()}
                {applyError && (
                  <p className="rounded-xl border border-danger/25 bg-danger/5 px-3 py-2 text-xs leading-5 text-danger">
                    {applyError}
                  </p>
                )}
              </>
            ) : null}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="tertiary" isDisabled={applying} onPress={() => handleClose({ applied: false })}>
              取消
            </Button>
            <Button
              onPress={() => void handleApply()}
              isDisabled={loading || Boolean(loadError) || !source}
              isPending={applying}
            >
              {({ isPending }) => (
                <>
                  {isPending ? <Spinner size="sm" color="current" /> : <Monitor size={14} />}
                  {isPending ? '正在设置…' : `设为壁纸${source ? ` · ${title.length > 16 ? `${title.slice(0, 16)}…` : title}` : ''}`}
                </>
              )}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
