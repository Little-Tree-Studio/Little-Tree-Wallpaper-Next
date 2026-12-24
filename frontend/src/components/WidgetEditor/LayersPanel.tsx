import { Button, ScrollShadow } from '@heroui/react';
import { ArrowDown, ArrowUp, Layers, Trash2 } from 'lucide-react';
import type { DynamicWidgetInstance } from '@/api/backend';
import type { WidgetDefinition } from '@/components/widgets/registry';

interface LayersPanelProps {
  widgets: DynamicWidgetInstance[];
  definitions: WidgetDefinition[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onMove: (id: string, mode: 'up' | 'down') => void;
  onDelete: (id: string) => void;
}

export default function LayersPanel({
  widgets,
  definitions,
  selectedId,
  onSelect,
  onMove,
  onDelete,
}: LayersPanelProps) {
  const rows = widgets.map((widget, index) => ({ widget, index })).reverse();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ScrollShadow className="min-h-0 flex-1">
        <div className="space-y-1.5 px-3 py-3">
          {rows.map(({ widget, index }) => {
            const definition = definitions.find((item) => item.type === widget.type);
            const Icon = definition?.icon ?? Layers;
            const isSelected = selectedId === widget.id;
            return (
              <div
                key={widget.id}
                className={`group relative flex items-center rounded-lg border px-1.5 py-1.5 transition-colors ${
                  isSelected
                    ? 'border-accent/45 bg-accent-soft'
                    : 'border-transparent hover:border-border hover:bg-surface-secondary'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(widget.id)}
                  aria-current={isSelected ? 'true' : undefined}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <span className={`flex size-7 shrink-0 items-center justify-center rounded-md ${isSelected ? 'bg-accent/15 text-accent' : 'bg-surface-secondary text-muted'}`}>
                    <Icon size={14} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-medium leading-4">{definition?.label ?? widget.type}</span>
                    <span className="block truncate text-[10px] tabular-nums leading-4 text-muted">
                      图层 {index + 1} · {Math.round(widget.x)}, {Math.round(widget.y)} · {Math.round(widget.width)}×{Math.round(widget.height)}
                    </span>
                  </span>
                </button>
                <div className="absolute right-1 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded-md border border-border bg-surface/95 p-0.5 shadow-sm backdrop-blur-sm group-hover:flex group-focus-within:flex">
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    aria-label="上移一层"
                    isDisabled={index === widgets.length - 1}
                    onPress={() => onMove(widget.id, 'up')}
                  >
                    <ArrowUp size={13} />
                  </Button>
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    aria-label="下移一层"
                    isDisabled={index === 0}
                    onPress={() => onMove(widget.id, 'down')}
                  >
                    <ArrowDown size={13} />
                  </Button>
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    aria-label="删除小组件"
                    onPress={() => onDelete(widget.id)}
                  >
                    <Trash2 size={13} />
                  </Button>
                </div>
              </div>
            );
          })}
          {rows.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Layers size={20} className="text-muted" />
              <p className="text-sm text-muted">画布还是空的</p>
              <p className="text-xs text-muted">从组件库添加第一个组件</p>
            </div>
          )}
        </div>
      </ScrollShadow>
      <p className="shrink-0 border-t border-border px-3 py-2 text-[11px] leading-4 text-muted">
        顶部图层显示在最前面，可单独调整顺序
      </p>
    </div>
  );
}
