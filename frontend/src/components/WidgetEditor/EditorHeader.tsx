import { Button, Chip, ListBox, Select, Separator } from '@heroui/react';
import { Check, LayoutTemplate, Redo2, Save, Undo2, X } from 'lucide-react';
import type { DisplayResolution } from '@/api/backend';
import type { PendingAction } from './useWidgetSceneEditor';

interface EditorHeaderProps {
  dirty: boolean;
  widgetCount: number;
  displays: DisplayResolution[];
  displayId: string;
  onDisplayChange: (id: string) => void;
  pending: PendingAction;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onApply: () => void;
  onClose: () => void;
}

export default function EditorHeader({
  dirty,
  widgetCount,
  displays,
  displayId,
  onDisplayChange,
  pending,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSave,
  onApply,
  onClose,
}: EditorHeaderProps) {
  return (
    <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <LayoutTemplate size={16} />
        </span>
        <h1 className="truncate text-sm font-semibold">小组件布局</h1>
        <Chip size="sm" variant="soft" color={dirty ? 'warning' : 'default'}>
          {dirty ? '未保存' : '已同步'}
        </Chip>
        <span className="hidden text-xs text-muted sm:inline">{widgetCount} 个组件</span>
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        {displays.length > 0 && (
          <Select aria-label="预览显示器" className="w-60" value={displayId} onChange={(key) => onDisplayChange(String(key))}>
            <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
            <Select.Popover>
              <ListBox>
                {displays.map((item) => (
                  <ListBox.Item key={item.id} id={item.id} textValue={`${item.name} ${item.width} x ${item.height}`}>
                    <span className="truncate">{item.name} · {item.width}×{item.height}</span>
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        )}
        <div className="flex items-center gap-1">
          <Button isIconOnly size="sm" variant="secondary" aria-label="撤销" onPress={onUndo} isDisabled={!canUndo}>
            <Undo2 size={15} />
          </Button>
          <Button isIconOnly size="sm" variant="secondary" aria-label="重做" onPress={onRedo} isDisabled={!canRedo}>
            <Redo2 size={15} />
          </Button>
        </div>
        <Separator orientation="vertical" className="mx-0.5 h-6" />
        <Button size="sm" variant="secondary" onPress={onSave} isPending={pending === 'save'} isDisabled={pending !== ''}>
          <Save size={15} />保存
        </Button>
        <Button size="sm" onPress={onApply} isPending={pending === 'apply'} isDisabled={pending !== ''}>
          <Check size={15} />保存并应用
        </Button>
        <Button isIconOnly size="sm" variant="ghost" aria-label="关闭编辑器" onPress={onClose} isDisabled={pending !== ''}>
          <X size={17} />
        </Button>
      </div>
    </header>
  );
}
