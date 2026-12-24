import { Button, Description, Input, Label, ListBox, Select, TextField, ToggleButton } from '@heroui/react';
import { Check } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface SimpleOption {
  id: string;
  label: string;
}

export function SimpleOptionButton({
  selected,
  icon: Icon,
  title,
  description,
  onPress,
}: {
  selected: boolean;
  icon?: LucideIcon;
  title: string;
  description: string;
  onPress: () => void;
}) {
  return (
    <Button
      fullWidth
      variant={selected ? 'secondary' : 'outline'}
      aria-pressed={selected}
      className="h-auto justify-start gap-3 whitespace-normal p-3 text-left"
      onPress={onPress}
    >
      {Icon && (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-soft-foreground">
          <Icon size={16} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs font-normal text-muted">{description}</span>
      </span>
      {selected && <Check size={15} className="shrink-0 text-primary" />}
    </Button>
  );
}

export function SimpleSelectField({
  label,
  value,
  options,
  onChange,
  className,
  description,
  placeholder,
  isDisabled,
}: {
  label: string;
  value: string;
  options: SimpleOption[];
  onChange: (value: string) => void;
  className?: string;
  description?: string;
  placeholder?: string;
  isDisabled?: boolean;
}) {
  return (
    <div className={className}>
      <Select
        value={value}
        placeholder={placeholder}
        isDisabled={isDisabled}
        onChange={(key) => onChange(String(key ?? ''))}
      >
        <Label>{label}</Label>
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {options.map((option) => (
              <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
                {option.label}
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
      {description && <Description className="mt-1 text-xs">{description}</Description>}
    </div>
  );
}

export function SimpleNumberField({
  label,
  value,
  onChange,
  min = 1,
  max,
  className,
  description,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  className?: string;
  description?: string;
}) {
  return (
    <TextField
      className={className}
      value={String(value)}
      onChange={(next) => {
        if (String(next).trim() === '') return;
        const parsed = Number(next);
        if (!Number.isFinite(parsed)) return;
        const clamped = Math.min(max ?? Number.MAX_SAFE_INTEGER, Math.max(min, Math.trunc(parsed)));
        onChange(clamped);
      }}
    >
      <Label>{label}</Label>
      <Input type="number" min={min} max={max} />
      {description && <Description>{description}</Description>}
    </TextField>
  );
}

export function SimpleTextField({
  label,
  value,
  onChange,
  type,
  placeholder,
  className,
  description,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'time' | 'date' | 'number';
  placeholder?: string;
  className?: string;
  description?: string;
}) {
  return (
    <TextField className={className} value={value} onChange={(next) => onChange(String(next))}>
      <Label>{label}</Label>
      <Input type={type || 'text'} placeholder={placeholder} />
      {description && <Description>{description}</Description>}
    </TextField>
  );
}

export const SIMPLE_WEEKDAY_OPTIONS = [
  { day: 1, label: '周一' },
  { day: 2, label: '周二' },
  { day: 3, label: '周三' },
  { day: 4, label: '周四' },
  { day: 5, label: '周五' },
  { day: 6, label: '周六' },
  { day: 0, label: '周日' },
] as const;

const WEEKDAY_PRESETS = [
  { label: '每天', days: [0, 1, 2, 3, 4, 5, 6] },
  { label: '工作日', days: [1, 2, 3, 4, 5] },
  { label: '周末', days: [0, 6] },
] as const;

export function SimpleWeekdayPicker({
  value,
  onChange,
}: {
  value: number[];
  onChange: (days: number[]) => void;
}) {
  const selected = new Set(value);
  const toggle = (day: number) => {
    const next = selected.has(day) ? value.filter((item) => item !== day) : [...value, day];
    onChange([...new Set(next)].sort((a, b) => a - b));
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">执行日期</span>
        <div className="flex gap-1">
          {WEEKDAY_PRESETS.map((preset) => (
            <Button
              key={preset.label}
              size="sm"
              variant="ghost"
              className="h-6 min-h-6 px-2 text-[11px]"
              onPress={() => onChange([...preset.days])}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {SIMPLE_WEEKDAY_OPTIONS.map((item) => (
          <ToggleButton
            key={item.day}
            size="sm"
            isSelected={selected.has(item.day)}
            onChange={() => toggle(item.day)}
            className="h-8 min-w-11 px-2 text-xs"
          >
            {item.label}
          </ToggleButton>
        ))}
      </div>
    </div>
  );
}

export function SimpleSelectionFields({
  label = '从结果中选择',
  selection,
  index,
  onSelectionChange,
  onIndexChange,
  className,
}: {
  label?: string;
  selection: 'random' | 'first' | 'index';
  index: number;
  onSelectionChange: (selection: 'random' | 'first' | 'index') => void;
  onIndexChange: (index: number) => void;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-start gap-3 ${className || ''}`}>
      <SimpleSelectField
        className="w-44"
        label={label}
        value={selection}
        onChange={(value) => onSelectionChange(value as 'random' | 'first' | 'index')}
        options={[
          { id: 'random', label: '随机一张' },
          { id: 'first', label: '第一张' },
          { id: 'index', label: '指定序号' },
        ]}
      />
      {selection === 'index' && (
        <SimpleNumberField className="w-28" label="序号" min={1} value={index} onChange={onIndexChange} />
      )}
    </div>
  );
}
