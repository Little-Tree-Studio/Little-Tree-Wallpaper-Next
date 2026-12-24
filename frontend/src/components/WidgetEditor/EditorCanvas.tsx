import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Button, ListBox, Select } from '@heroui/react';
import { Monitor, MousePointer2, PanelRight } from 'lucide-react';
import DynamicDesktop, { DesktopPreviewOverlay } from '@/components/DynamicDesktop';
import type { WidgetDragStatus } from '@/components/DynamicDesktop';
import type { DisplayResolution, DynamicWallpaperScene, DynamicWidgetInstance } from '@/api/backend';

interface EditorCanvasProps {
  scene: DynamicWallpaperScene;
  display: DisplayResolution;
  selectedId: string | null;
  canvasRef: RefObject<HTMLDivElement | null>;
  dragStatus: WidgetDragStatus | null;
  libraryDragActive: boolean;
  showDesktopChrome: boolean;
  onToggleDesktopChrome: () => void;
  onSelect: (id: string | null) => void;
  onChange: (widgets: DynamicWidgetInstance[]) => void;
  onDragStatusChange: (status: WidgetDragStatus | null) => void;
  onRequestDelete: (id: string) => void;
  onRequestDuplicate: (id: string) => void;
}

export default function EditorCanvas({
  scene,
  display,
  selectedId,
  canvasRef,
  dragStatus,
  libraryDragActive,
  showDesktopChrome,
  onToggleDesktopChrome,
  onSelect,
  onChange,
  onDragStatusChange,
  onRequestDelete,
  onRequestDuplicate,
}: EditorCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [fitSize, setFitSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<'fit' | number>('fit');

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const update = () => {
      const rect = stage.getBoundingClientRect();
      const ratio = display.width / display.height;
      const availableWidth = Math.max(1, rect.width - 56);
      const availableHeight = Math.max(1, rect.height - 56);
      if (availableWidth / availableHeight > ratio) {
        setFitSize({ width: availableHeight * ratio, height: availableHeight });
      } else {
        setFitSize({ width: availableWidth, height: availableWidth / ratio });
      }
    };
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    update();
    return () => observer.disconnect();
  }, [display.width, display.height]);

  const fitScale = fitSize.width > 0 ? fitSize.width / display.width : 0;
  const scale = zoom === 'fit' ? fitScale : zoom / 100;
  const frameWidth = display.width * scale;
  const frameHeight = display.height * scale;

  return (
    <div ref={stageRef} className="widget-editor-stage relative size-full min-h-0 min-w-0 overflow-hidden rounded-2xl border border-border">
      <div className="absolute inset-0 overflow-auto">
        <div className={`flex min-h-full min-w-full p-7 ${zoom === 'fit' ? 'size-full items-center justify-center' : 'items-start justify-start'}`}>
          <div
            ref={canvasRef}
            className={`relative shrink-0 overflow-hidden rounded-xl bg-black shadow-[0_30px_80px_-30px_rgb(0_0_0/0.65)] ring-1 transition-[box-shadow,border-color] ${
              libraryDragActive ? 'ring-2 ring-primary' : 'ring-border'
            }`}
            style={{ width: frameWidth, height: frameHeight }}
          >
            <div
              className="absolute left-0 top-0 origin-top-left"
              style={{
                width: display.width,
                height: display.height,
                transform: `scale(${scale})`,
              }}
            >
              <DynamicDesktop
                scene={scene}
                editing
                editingScale={scale}
                selectedId={selectedId}
                onSelect={onSelect}
                onChange={onChange}
                showDragStatus={false}
                onDragStatusChange={onDragStatusChange}
                onRequestDelete={onRequestDelete}
                onRequestDuplicate={onRequestDuplicate}
              />
            </div>
            {showDesktopChrome && <DesktopPreviewOverlay display={display} />}
            {dragStatus && (
              <div className="pointer-events-none absolute left-1/2 top-3 z-40 -translate-x-1/2 rounded-lg bg-black/75 px-3 py-1.5 text-[11px] font-medium text-white shadow-lg backdrop-blur-md">
                {dragStatus.x}%, {dragStatus.y}%
                {dragStatus.mode === 'resize' && dragStatus.width !== undefined && dragStatus.height !== undefined
                  ? ` · ${dragStatus.width}% × ${dragStatus.height}%`
                  : ' · 1% 网格'}
              </div>
            )}
            {scene.widgets.length === 0 && (
              <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/45 text-white/85 backdrop-blur-[2px]">
                <MousePointer2 size={22} />
                <p className="text-sm font-medium">从左侧拖入一个小组件</p>
                <p className="text-xs text-white/60">或点击组件库中的卡片快速添加</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex items-start justify-between gap-3">
        <div className="flex items-center gap-1.5 rounded-lg bg-surface/90 px-2.5 py-1.5 text-[11px] font-medium text-muted shadow-sm backdrop-blur-md">
          <Monitor size={13} />
          <span>{display.name}</span>
        </div>
        <div className="pointer-events-auto flex items-center gap-1.5">
          <Select
            aria-label="画布缩放"
            className="w-24"
            value={zoom === 'fit' ? 'fit' : String(zoom)}
            onChange={(key) => setZoom(key === 'fit' ? 'fit' : Number(key))}
          >
            <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id="fit" textValue="适配画布">适配画布<ListBox.ItemIndicator /></ListBox.Item>
                <ListBox.Item id="50" textValue="50%">50%<ListBox.ItemIndicator /></ListBox.Item>
                <ListBox.Item id="75" textValue="75%">75%<ListBox.ItemIndicator /></ListBox.Item>
                <ListBox.Item id="100" textValue="100%">100%<ListBox.ItemIndicator /></ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>
          <Button size="sm" variant={showDesktopChrome ? 'secondary' : 'ghost'} onPress={onToggleDesktopChrome}>
            <Monitor size={14} />{showDesktopChrome ? '隐藏桌面元素' : '显示桌面元素'}
          </Button>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-3 bottom-3 z-30 flex items-end justify-between gap-3">
        <div className="flex items-center gap-1.5 rounded-lg bg-surface/90 px-2.5 py-1.5 text-[11px] text-muted shadow-sm backdrop-blur-md">
          <PanelRight size={13} />
          <span>{display.width} × {display.height}</span>
          <span className="text-muted/60">·</span>
          <span>{(display.width / display.height).toFixed(2)}:1</span>
        </div>
        <div className="rounded-lg bg-surface/90 px-2.5 py-1.5 text-[11px] tabular-nums text-muted shadow-sm backdrop-blur-md">
          {scale > 0 ? `${zoom === 'fit' ? '适配 ' : ''}${Math.round(scale * 100)}%` : '适配'}
        </div>
      </div>
    </div>
  );
}
