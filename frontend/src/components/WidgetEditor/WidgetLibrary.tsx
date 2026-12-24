import { useMemo, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { Input, ScrollShadow } from '@heroui/react';
import { Plus, Search } from 'lucide-react';
import type { WidgetDefinition } from '@/components/widgets/registry';

export interface LibraryDrag {
  type: string;
  label: string;
  pointerId: number;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  overCanvas: boolean;
}

const GROUP_ORDER = ['时间与日期', '文字与灵感', '状态与目标', '插件组件'];

interface WidgetLibraryProps {
  definitions: WidgetDefinition[];
  query: string;
  onQueryChange: (value: string) => void;
  canvasRef: RefObject<HTMLDivElement | null>;
  onCreate: (type: string, center?: { x: number; y: number }) => void;
  onDragChange: (drag: LibraryDrag | null) => void;
}

export default function WidgetLibrary({
  definitions,
  query,
  onQueryChange,
  canvasRef,
  onCreate,
  onDragChange,
}: WidgetLibraryProps) {
  const dragRef = useRef<LibraryDrag | null>(null);

  const groups = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const filtered = definitions.filter((definition) => {
      if (!normalized) return true;
      return [definition.label, definition.description, definition.category ?? '', ...(definition.keywords ?? [])]
        .join(' ')
        .toLowerCase()
        .includes(normalized);
    });
    const buckets = new Map<string, WidgetDefinition[]>();
    for (const definition of filtered) {
      const group = definition.category ?? (definition.pluginId ? '插件组件' : '其他');
      const current = buckets.get(group) ?? [];
      current.push(definition);
      buckets.set(group, current);
    }
    return [...buckets.entries()].sort(([a], [b]) => {
      const ai = GROUP_ORDER.indexOf(a);
      const bi = GROUP_ORDER.indexOf(b);
      return (ai < 0 ? GROUP_ORDER.length : ai) - (bi < 0 ? GROUP_ORDER.length : bi);
    });
  }, [definitions, query]);

  const isOverCanvas = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return Boolean(rect
      && clientX >= rect.left
      && clientX <= rect.right
      && clientY >= rect.top
      && clientY <= rect.bottom);
  };

  const dropOnCanvas = (type: string, clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    onCreate(type, {
      x: ((clientX - rect.left) / rect.width) * 100,
      y: ((clientY - rect.top) / rect.height) * 100,
    });
  };

  const beginDrag = (definition: WidgetDefinition, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const next: LibraryDrag = {
      type: definition.type,
      label: definition.label,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      overCanvas: isOverCanvas(event.clientX, event.clientY),
    };
    dragRef.current = next;
    onDragChange(next);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (current?.pointerId !== event.pointerId) return;
    event.preventDefault();
    const next = {
      ...current,
      clientX: event.clientX,
      clientY: event.clientY,
      overCanvas: isOverCanvas(event.clientX, event.clientY),
    };
    dragRef.current = next;
    onDragChange(next);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (current?.pointerId !== event.pointerId) return;
    event.preventDefault();
    dragRef.current = null;
    onDragChange(null);
    const moved = Math.hypot(event.clientX - current.startX, event.clientY - current.startY);
    if (moved < 5) onCreate(current.type);
    else if (isOverCanvas(event.clientX, event.clientY)) dropOnCanvas(current.type, event.clientX, event.clientY);
  };

  const cancelDrag = () => {
    dragRef.current = null;
    onDragChange(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative shrink-0 px-3 pb-2">
        <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-muted" />
        <Input
          aria-label="搜索小组件"
          className="pl-9"
          variant="secondary"
          placeholder="搜索组件…"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>
      <ScrollShadow className="min-h-0 flex-1">
        <div className="space-y-4 px-3 pb-4">
          {groups.map(([group, items]) => (
            <section key={group} className="space-y-2">
              <div className="flex items-center gap-2 px-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{group}</span>
                <span className="h-px flex-1 bg-border" />
                <span className="text-[10px] tabular-nums text-muted">{items.length}</span>
              </div>
              {items.map((definition) => {
                const Icon = definition.icon;
                return (
                  <div
                    key={definition.type}
                    role="button"
                    tabIndex={0}
                    aria-label={`添加${definition.label}`}
                    className="group w-full cursor-grab touch-none select-none active:cursor-grabbing"
                    onPointerDown={(event) => beginDrag(definition, event)}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={cancelDrag}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onCreate(definition.type);
                      }
                    }}
                  >
                    <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface px-2.5 py-2 text-left transition-colors group-hover:border-accent/40 group-hover:bg-surface-secondary group-focus-visible:outline-2 group-focus-visible:outline-primary">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                        <Icon size={15} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium leading-5">{definition.label}</span>
                          <span className="hidden shrink-0 text-[10px] tabular-nums text-muted lg:inline">{definition.width}×{definition.height}</span>
                        </div>
                        <p className="line-clamp-1 text-[11px] leading-4 text-muted">{definition.description}</p>
                      </div>
                      <Plus size={14} className="hidden shrink-0 text-muted opacity-0 transition-opacity group-hover:opacity-100 lg:block" />
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
          {groups.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Search size={20} className="text-muted" />
              <p className="text-sm text-muted">没有匹配的组件</p>
              <p className="text-xs text-muted">试试其他关键词</p>
            </div>
          )}
        </div>
      </ScrollShadow>
      <p className="shrink-0 border-t border-border px-3 py-2 text-[11px] leading-4 text-muted">
        拖拽或点击添加
      </p>
    </div>
  );
}
