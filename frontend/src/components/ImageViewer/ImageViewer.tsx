import { useState, useEffect, useCallback, useRef } from 'react';
import {
  X, RotateCw, ZoomIn, ZoomOut, Maximize, Heart, Image as ImageIcon,
  Copy, ChevronLeft, ChevronRight, Save, PanelsTopLeft, ExternalLink,
  ClipboardCopy, SlidersHorizontal, ImageOff,
} from 'lucide-react';
import { Button, Kbd, Label, ListBox, Separator, Spinner, Tooltip, toast } from '@heroui/react';
import { useImageViewer } from './context';
import {
  copyToClipboard, addFavorite, getFavorites, removeFavorite, saveAsWithProgress,
  openWithSystemWithProgress, copyImageToClipboardWithProgress, notifyFavoritesChanged,
} from '@/api/backend';
import LoadingImage from '@/components/LoadingImage';
import { useSetWallpaper } from '@/components/WallpaperSetter';
import { safeNameForFile } from '@/lib/download';
import { useNavigate } from '@/lib/router';
import { setImageEditorSession } from '@/lib/imageEditorSession';

interface TooltipIconButtonProps {
  onPress: (e?: any) => void;
  ariaLabel: string;
  tooltip: string;
  className?: string;
  children: React.ReactNode;
}

interface ImageViewerContextMenuState {
  x: number;
  y: number;
}

const CONTEXT_MENU_WIDTH = 252;
const CONTEXT_MENU_MARGIN = 8;

function stableResourceUrl(value?: string | null): string {
  if (!value) return '';
  try {
    const parsed = new URL(value, window.location.origin);
    if (parsed.pathname === '/api/cnu-image' || parsed.pathname === '/api/pixiv-image' || parsed.pathname === '/api/sniff-image') {
      return parsed.searchParams.get('url') || value;
    }
    if (parsed.pathname === '/api/preview') {
      return parsed.searchParams.get('path') || value;
    }
  } catch {
    return value;
  }
  return value;
}

function ThumbnailImage({ src, title }: { src?: string; title?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="flex h-14 w-24 items-center justify-center bg-black/60">
        <ImageOff size={16} className="text-white/40" />
      </div>
    );
  }
  return (
    <LoadingImage
      src={src}
      alt={title || ''}
      className="h-14 w-24 bg-surface-secondary object-cover"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function TooltipIconButton({
  onPress,
  ariaLabel,
  tooltip,
  className,
  children,
}: TooltipIconButtonProps) {
  return (
    <Tooltip delay={0}>
      <Button
        isIconOnly
        variant="ghost"
        className={className ?? 'rounded p-2 text-white/70 hover:bg-white/10 hover:text-white'}
        onPress={onPress}
        aria-label={ariaLabel}
      >
        {children}
      </Button>
      <Tooltip.Content>
        <p>{tooltip}</p>
      </Tooltip.Content>
    </Tooltip>
  );
}

export default function ImageViewer() {
  const navigate = useNavigate();
  const { openSetWallpaper } = useSetWallpaper();
  const { isOpen, items, currentIndex, options, closeViewer, goNext, goPrev, goTo } = useImageViewer();
  const [rotation, setRotation] = useState(0);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [showThumbnails, setShowThumbnails] = useState(true);
  const [isImageLoading, setIsImageLoading] = useState(true);
  const [imageLoadError, setImageLoadError] = useState(false);
  const [imageAttempt, setImageAttempt] = useState(0);
  const [favoriteId, setFavoriteId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ImageViewerContextMenuState | null>(null);
  const [mounted, setMounted] = useState(isOpen);
  const [exiting, setExiting] = useState(false);
  const imgContainerRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  const currentItem = items[currentIndex];

  const resetTransform = useCallback(() => {
    setRotation(0);
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (isOpen) {
      resetTransform();
      setIsImageLoading(true);
      setImageLoadError(false);
      setImageAttempt(0);
      setContextMenu(null);
    }
  }, [isOpen, currentIndex, currentItem?.src, resetTransform]);

  useEffect(() => {
    if (!isOpen || !currentItem) return;
    let cancelled = false;
    const sourceUrl = stableResourceUrl(currentItem.source_url || currentItem.src);
    const previewUrl = stableResourceUrl(currentItem.preview_url || currentItem.src);
    const localPath = currentItem.local_path || '';

    setFavoriteId(null);
    getFavorites()
      .then((favorites) => {
        if (cancelled) return;
        const match = favorites.items.find((favorite) => (
          (sourceUrl && stableResourceUrl(favorite.source_url) === sourceUrl)
          || (previewUrl && stableResourceUrl(favorite.preview_url) === previewUrl)
          || (localPath && favorite.local_path === localPath)
        ));
        setFavoriteId(match?.id || null);
      })
      .catch(() => {
        if (!cancelled) setFavoriteId(null);
      });

    return () => { cancelled = true; };
  }, [isOpen, currentItem]);

  useEffect(() => {
    if (!contextMenu) return;
    const frame = window.requestAnimationFrame(() => {
      const menu = contextMenuRef.current;
      if (!menu) return;
      const bounds = menu.getBoundingClientRect();
      const x = Math.max(CONTEXT_MENU_MARGIN, Math.min(contextMenu.x, window.innerWidth - bounds.width - CONTEXT_MENU_MARGIN));
      const y = Math.max(CONTEXT_MENU_MARGIN, Math.min(contextMenu.y, window.innerHeight - bounds.height - CONTEXT_MENU_MARGIN));
      if (x !== contextMenu.x || y !== contextMenu.y) setContextMenu({ x, y });
      menu.querySelector<HTMLElement>('[role="option"]:not([aria-disabled="true"])')?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [contextMenu]);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      setExiting(false);
      return undefined;
    }
    if (!mounted) return undefined;
    setExiting(true);
    const timer = window.setTimeout(() => {
      setMounted(false);
      setExiting(false);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [isOpen, mounted]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    setScale((s) => Math.max(0.25, Math.min(5, s + delta)));
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (scale > 1) {
      setIsDragging(true);
      setDragStart({ x: e.clientX, y: e.clientY });
      setPanStart({ ...pan });
    }
  }, [scale, pan]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    setPan({ x: panStart.x + dx, y: panStart.y + dy });
  }, [isDragging, dragStart, panStart]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  const handleBackdropClick = useCallback((e: React.MouseEvent) => {
    if (contextMenu) {
      setContextMenu(null);
      return;
    }
    if (e.target === e.currentTarget) {
      closeViewer();
    }
  }, [closeViewer, contextMenu]);

  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      x: Math.max(CONTEXT_MENU_MARGIN, Math.min(event.clientX, window.innerWidth - CONTEXT_MENU_WIDTH - CONTEXT_MENU_MARGIN)),
      y: Math.max(CONTEXT_MENU_MARGIN, event.clientY),
    });
  };

  const handleRotate = () => {
    setRotation((r) => (r + 90) % 360);
  };

  const handleZoomIn = () => {
    setScale((s) => Math.min(s + 0.25, 5));
  };

  const handleZoomOut = () => {
    setScale((s) => Math.max(s - 0.25, 0.25));
  };

  const handleReset = () => {
    resetTransform();
  };

  const handleSetWallpaper = async () => {
    if (!currentItem) return;
    const url = currentItem.src || currentItem.preview_url || currentItem.source_url;
    if (!url && !currentItem.local_path) {
      toast.danger('没有可用的图片来源', { timeout: 0 });
      return;
    }
    const safeName = safeNameForFile(currentItem.title, 'wallpaper');
    void openSetWallpaper({
      url: url || '',
      filename: `${safeName}.jpg`,
      local_path: currentItem.local_path,
      title: currentItem.title || safeName,
      preview_url: currentItem.preview_url || currentItem.src,
    });
  };

  const handleOpenWithSystem = async () => {
    if (!currentItem) return;
    const url = currentItem.src || currentItem.source_url;
    if (!url && !currentItem.local_path) {
      toast.danger('没有可用的图片来源', { timeout: 0 });
      return;
    }
    const safeName = safeNameForFile(currentItem.title, 'image');
    await openWithSystemWithProgress(url || '', `${safeName}.jpg`, currentItem.local_path);
  };

  const handleFavorite = async () => {
    if (!currentItem) return;
    try {
      if (favoriteId) {
        await removeFavorite(favoriteId);
        setFavoriteId(null);
        notifyFavoritesChanged();
        toast.success('已取消收藏', { timeout: 2500 });
        return;
      }
      const favorite = await addFavorite({
        folder_id: 'default',
        title: currentItem.title || '未命名',
        description: currentItem.description || '',
        tags: currentItem.tags || [],
        preview_url: currentItem.preview_url || currentItem.src,
        local_path: currentItem.local_path || null,
        source_type: currentItem.source_type || 'unknown',
        source_name: currentItem.source_name,
        source_url: currentItem.source_url || currentItem.src,
        source_page_url: currentItem.source_page_url,
      });
      setFavoriteId(favorite.id);
      notifyFavoritesChanged();
      toast.success('已添加到收藏', { timeout: 2500 });
    } catch (error) {
      toast.danger(favoriteId ? '取消收藏失败' : '收藏失败', {
        description: error instanceof Error ? error.message : '请稍后重试',
        timeout: 0,
      });
    }
  };

  const handleSaveAs = async () => {
    if (!currentItem) return;
    const safeName = safeNameForFile(currentItem.title, 'wallpaper');
    const url = currentItem.src || currentItem.source_url;
    if (!url) {
      toast.danger('没有可保存的数据', { timeout: 0 });
      return;
    }
    await saveAsWithProgress(url, `${safeName}.jpg`);
  };

  const handleCopyImage = async () => {
    if (!currentItem) return;
    const url = currentItem.src || currentItem.source_url;
    if (!url) {
      toast.danger('没有可复制的图片', { timeout: 0 });
      return;
    }
    await copyImageToClipboardWithProgress(url);
  };

  const handleCopyUrl = async () => {
    if (!currentItem) return;
    let url = currentItem.source_url;
    if (!url && currentItem.local_path) {
      url = currentItem.local_path;
    }
    if (!url && currentItem.src && !currentItem.src.startsWith('data:')) {
      url = currentItem.src;
    }
    if (url) await copyToClipboard(url);
  };

  const handleEdit = () => {
    if (!currentItem) return;
    setImageEditorSession({
      ...currentItem,
      returnPath: window.location.hash.replace(/^#/, '') || '/',
    });
    closeViewer();
    navigate('/image-editor');
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      // A dialog opened on top of the viewer (e.g. set wallpaper) owns the
      // keyboard; do not navigate or re-open viewer actions behind it.
      if (document.querySelector('.modal__backdrop:not([data-exiting="true"])')) return;
      if (contextMenu) {
        if (event.key === 'Escape') {
          event.preventDefault();
          setContextMenu(null);
        }
        return;
      }

      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && key === 'c') {
        event.preventDefault();
        if (!event.repeat) void (event.shiftKey ? handleCopyUrl() : handleCopyImage());
        return;
      }
      if (modifier && key === 's') {
        event.preventDefault();
        if (!event.repeat) void handleSaveAs();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      switch (key) {
        case 'escape':
          closeViewer();
          break;
        case 'arrowleft':
          event.preventDefault();
          goPrev();
          break;
        case 'arrowright':
          event.preventDefault();
          goNext();
          break;
        case '+':
        case '=':
          event.preventDefault();
          setScale((value) => Math.min(value + 0.25, 5));
          break;
        case '-':
          event.preventDefault();
          setScale((value) => Math.max(value - 0.25, 0.25));
          break;
        case 'r':
          handleRotate();
          break;
        case '0':
          handleReset();
          break;
        case 'e':
          if (!event.repeat) handleEdit();
          break;
        case 'f':
          if (!event.repeat) void handleFavorite();
          break;
        case 'w':
          if (!options.disableSetWallpaper && !event.repeat) void handleSetWallpaper();
          break;
        case 'o':
          if (!event.repeat) void handleOpenWithSystem();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, contextMenu, currentItem, favoriteId, options.disableSetWallpaper, closeViewer, goNext, goPrev]);

  const runContextMenuAction = (key: React.Key) => {
    const action = String(key);
    setContextMenu(null);
    if (action === 'copy-image') void handleCopyImage();
    else if (action === 'edit') handleEdit();
    else if (action === 'save-as') void handleSaveAs();
    else if (action === 'favorite') void handleFavorite();
    else if (action === 'set-wallpaper') void handleSetWallpaper();
    else if (action === 'open-system') void handleOpenWithSystem();
    else if (action === 'copy-link') void handleCopyUrl();
    else if (action === 'zoom-in') handleZoomIn();
    else if (action === 'zoom-out') handleZoomOut();
    else if (action === 'rotate') handleRotate();
    else if (action === 'reset') handleReset();
    else if (action === 'previous') goPrev();
    else if (action === 'next') goNext();
  };

  if (!mounted || !currentItem) return null;

  const transformStyle: React.CSSProperties = {
    transform: `translate(${pan.x}px, ${pan.y}px) rotate(${rotation}deg) scale(${scale})`,
    transition: isDragging ? 'none' : 'transform 0.2s ease',
    cursor: scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'default',
    maxWidth: '100%',
    maxHeight: '100%',
    objectFit: 'contain',
  };

  return (
    <div
      className="image-viewer fixed inset-x-0 bottom-0 top-11 z-50 flex flex-col bg-black/95"
      data-exiting={exiting || undefined}
      onClick={handleBackdropClick}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onPointerDown={() => contextMenu && setContextMenu(null)}
    >
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 py-2 text-white/80"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 text-sm">
          <span>{currentIndex + 1} / {items.length}</span>
          {currentItem.title && (
            <span className="max-w-[300px] truncate text-white/60">{currentItem.title}</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <TooltipIconButton
            onPress={handleEdit}
            ariaLabel="编辑图片"
            tooltip="编辑图片"
            className="rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <SlidersHorizontal size={16} />
          </TooltipIconButton>
          <TooltipIconButton
            onPress={handleCopyUrl}
            ariaLabel="复制链接"
            tooltip="复制链接"
            className="rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <Copy size={16} />
          </TooltipIconButton>
          <TooltipIconButton
            onPress={closeViewer}
            ariaLabel="关闭 (Esc)"
            tooltip="关闭 (Esc)"
            className="rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <X size={18} />
          </TooltipIconButton>
        </div>
      </div>

      {/* Main image area */}
      <div
        ref={imgContainerRef}
        className="image-viewer__stage relative flex flex-1 items-center justify-center overflow-hidden"
        onWheel={handleWheel}
        onClick={handleBackdropClick}
        onContextMenu={handleContextMenu}
      >
        {items.length > 1 && (
          <>
            <TooltipIconButton
              onPress={(e: any) => { e?.stopPropagation?.(); goPrev(); }}
              ariaLabel="上一张 (←)"
              tooltip="上一张 (←)"
              className="absolute left-2 z-10 rounded-full bg-black/40 p-2 text-white/80 hover:bg-black/60 hover:text-white"
            >
              <ChevronLeft size={24} />
            </TooltipIconButton>
            <TooltipIconButton
              onPress={(e: any) => { e?.stopPropagation?.(); goNext(); }}
              ariaLabel="下一张 (→)"
              tooltip="下一张 (→)"
              className="absolute right-2 z-10 rounded-full bg-black/40 p-2 text-white/80 hover:bg-black/60 hover:text-white"
            >
              <ChevronRight size={24} />
            </TooltipIconButton>
          </>
        )}

        {isImageLoading && !imageLoadError && (
          <div
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-white/70"
            role="status"
            aria-live="polite"
          >
            <Spinner size="lg" color="current" />
            <span className="text-sm">正在加载完整图片</span>
          </div>
        )}

        {imageLoadError && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-sm text-white/70">
            <ImageOff size={28} aria-hidden="true" />
            <span>完整图片加载失败</span>
            <span className="pointer-events-auto">
              <Button
                size="sm"
                variant="secondary"
                aria-label="重试加载完整图片"
                onPress={() => {
                  setImageLoadError(false);
                  setIsImageLoading(true);
                  setImageAttempt((value) => value + 1);
                }}
              >
                <RotateCw size={14} /> 重试
              </Button>
            </span>
          </div>
        )}

        <LoadingImage
          key={`${currentItem.src}:${imageAttempt}`}
          src={currentItem.src}
          alt={currentItem.title || '图片'}
          className={`select-none ${imageLoadError ? 'opacity-0' : ''}`}
          style={transformStyle}
          onLoad={() => {
            setIsImageLoading(false);
            setImageLoadError(false);
          }}
          onError={() => {
            setIsImageLoading(false);
            setImageLoadError(true);
          }}
          onMouseDown={handleMouseDown}
          onClick={(e) => e.stopPropagation()}
          draggable={false}
        />
      </div>

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="context-menu-enter fixed z-[60] max-h-[calc(100vh-1rem)] w-[252px] overflow-y-auto rounded-xl border border-border bg-background/98 p-1.5 text-foreground shadow-xl backdrop-blur"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <ListBox aria-label={`${currentItem.title || '当前图片'} 操作`} selectionMode="none" onAction={runContextMenuAction}>
            <ListBox.Section>
              <ListBox.Item id="edit" textValue="编辑图片"><SlidersHorizontal size={16} className="text-muted" /><Label>编辑图片</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>E</Kbd.Content></Kbd></ListBox.Item>
              <ListBox.Item id="copy-image" textValue="复制图片"><ClipboardCopy size={16} className="text-muted" /><Label>复制图片</Label><Kbd className="ms-auto" variant="light"><Kbd.Abbr keyValue="ctrl" /><Kbd.Content>C</Kbd.Content></Kbd></ListBox.Item>
              <ListBox.Item id="save-as" textValue="另存为"><Save size={16} className="text-muted" /><Label>另存为</Label><Kbd className="ms-auto" variant="light"><Kbd.Abbr keyValue="ctrl" /><Kbd.Content>S</Kbd.Content></Kbd></ListBox.Item>
              <ListBox.Item id="favorite" textValue={favoriteId ? '取消收藏' : '收藏图片'}><Heart size={16} className={favoriteId ? 'text-danger' : 'text-muted'} fill={favoriteId ? 'currentColor' : 'none'} /><Label>{favoriteId ? '取消收藏' : '收藏图片'}</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>F</Kbd.Content></Kbd></ListBox.Item>
            </ListBox.Section>
            <Separator />
            <ListBox.Section>
              {!options.disableSetWallpaper && <ListBox.Item id="set-wallpaper" textValue="设为壁纸"><ImageIcon size={16} className="text-muted" /><Label>设为壁纸</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>W</Kbd.Content></Kbd></ListBox.Item>}
              <ListBox.Item id="open-system" textValue="使用系统默认打开"><ExternalLink size={16} className="text-muted" /><Label>使用系统默认打开</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>O</Kbd.Content></Kbd></ListBox.Item>
              <ListBox.Item id="copy-link" textValue="复制链接"><Copy size={16} className="text-muted" /><Label>复制链接</Label><Kbd className="ms-auto" variant="light"><Kbd.Abbr keyValue="ctrl" /><Kbd.Abbr keyValue="shift" /><Kbd.Content>C</Kbd.Content></Kbd></ListBox.Item>
            </ListBox.Section>
            <Separator />
            <ListBox.Section>
              <ListBox.Item id="zoom-in" textValue="放大"><ZoomIn size={16} className="text-muted" /><Label>放大</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>+</Kbd.Content></Kbd></ListBox.Item>
              <ListBox.Item id="zoom-out" textValue="缩小"><ZoomOut size={16} className="text-muted" /><Label>缩小</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>-</Kbd.Content></Kbd></ListBox.Item>
              <ListBox.Item id="rotate" textValue="顺时针旋转"><RotateCw size={16} className="text-muted" /><Label>顺时针旋转</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>R</Kbd.Content></Kbd></ListBox.Item>
              <ListBox.Item id="reset" textValue="重置视图"><Maximize size={16} className="text-muted" /><Label>重置视图</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>0</Kbd.Content></Kbd></ListBox.Item>
            </ListBox.Section>
            {items.length > 1 && (
              <>
                <Separator />
                <ListBox.Section>
                  <ListBox.Item id="previous" textValue="上一张"><ChevronLeft size={16} className="text-muted" /><Label>上一张</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>←</Kbd.Content></Kbd></ListBox.Item>
                  <ListBox.Item id="next" textValue="下一张"><ChevronRight size={16} className="text-muted" /><Label>下一张</Label><Kbd className="ms-auto" variant="light"><Kbd.Content>→</Kbd.Content></Kbd></ListBox.Item>
                </ListBox.Section>
              </>
            )}
          </ListBox>
        </div>
      )}

      {/* Bottom toolbar */}
      <div
        className="flex items-center justify-center gap-1 px-4 py-2 text-white/80"
        onClick={(e) => e.stopPropagation()}
      >
        <TooltipIconButton
          onPress={handleZoomOut}
          ariaLabel="缩小 (-)"
          tooltip="缩小 (-)"
        >
          <ZoomOut size={18} />
        </TooltipIconButton>
        <span className="min-w-[48px] text-center text-xs">{Math.round(scale * 100)}%</span>
        <TooltipIconButton
          onPress={handleZoomIn}
          ariaLabel="放大 (+)"
          tooltip="放大 (+)"
        >
          <ZoomIn size={18} />
        </TooltipIconButton>
        <div className="mx-2 h-5 w-px bg-white/20" />
        <TooltipIconButton
          onPress={handleRotate}
          ariaLabel="旋转 (R)"
          tooltip="旋转 (R)"
        >
          <RotateCw size={18} />
        </TooltipIconButton>
        <TooltipIconButton
          onPress={handleReset}
          ariaLabel="重置 (0)"
          tooltip="重置 (0)"
        >
          <Maximize size={18} />
        </TooltipIconButton>
        <div className="mx-2 h-5 w-px bg-white/20" />
        {!options.disableSetWallpaper && (
          <TooltipIconButton
            onPress={handleSetWallpaper}
            ariaLabel="设为壁纸 (W)"
            tooltip="设为壁纸 (W)"
          >
            <ImageIcon size={18} />
          </TooltipIconButton>
        )}
        <TooltipIconButton
          onPress={handleOpenWithSystem}
          ariaLabel="使用系统默认打开 (O)"
          tooltip="使用系统默认打开 (O)"
        >
          <ExternalLink size={18} />
        </TooltipIconButton>
          <TooltipIconButton
            onPress={handleFavorite}
            ariaLabel={`${favoriteId ? '取消收藏' : '收藏'} (F)`}
            tooltip={`${favoriteId ? '取消收藏' : '收藏'} (F)`}
            className={favoriteId
              ? 'rounded p-2 text-danger hover:bg-white/10 hover:text-danger'
              : undefined}
          >
            <Heart size={18} fill={favoriteId ? 'currentColor' : 'none'} />
          </TooltipIconButton>
        <TooltipIconButton
          onPress={handleSaveAs}
          ariaLabel="另存为 (Ctrl+S)"
          tooltip="另存为 (Ctrl+S)"
        >
          <Save size={18} />
        </TooltipIconButton>
        <TooltipIconButton
          onPress={handleCopyImage}
          ariaLabel="复制图片 (Ctrl+C)"
          tooltip="复制图片 (Ctrl+C)"
        >
          <ClipboardCopy size={18} />
        </TooltipIconButton>
        {items.length > 1 && (
          <>
            <div className="mx-2 h-5 w-px bg-white/20" />
            <TooltipIconButton
              onPress={() => setShowThumbnails((v) => !v)}
              ariaLabel="切换缩略图"
              tooltip={showThumbnails ? '隐藏缩略图' : '显示缩略图'}
              className={`rounded p-2 hover:bg-white/10 ${showThumbnails ? 'text-white' : 'text-white/50'}`}
            >
              <PanelsTopLeft size={18} />
            </TooltipIconButton>
          </>
        )}
      </div>

      {/* Copyright */}
      {currentItem.copyright && (
        <div
          className="px-4 py-1.5 text-center text-xs text-white/50"
          onClick={(e) => e.stopPropagation()}
        >
          {currentItem.copyright}
        </div>
      )}

      {/* Thumbnails */}
      {showThumbnails && items.length > 1 && (
        <div
          className="flex gap-2 overflow-x-auto px-4 pb-3"
          onClick={(e) => e.stopPropagation()}
        >
          {items.map((item, idx) => (
            <Tooltip key={idx} delay={0}>
              <Button
                variant="ghost"
                onPress={() => goTo(idx)}
                className={`relative h-auto shrink-0 overflow-hidden rounded p-0 transition-all ${
                  idx === currentIndex
                    ? 'ring-2 ring-primary'
                    : 'opacity-60 hover:opacity-100'
                }`}
              >
                <ThumbnailImage
                  key={item.preview_url || item.src}
                  src={item.preview_url || item.src}
                  title={item.title}
                />
              </Button>
              <Tooltip.Content>
                <p>{item.title ? `${idx + 1}. ${item.title}` : `第 ${idx + 1} 张`}</p>
              </Tooltip.Content>
            </Tooltip>
          ))}
        </div>
      )}
    </div>
  );
}
