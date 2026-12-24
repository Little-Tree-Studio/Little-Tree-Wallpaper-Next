import {
  Button, ColorArea, ColorPicker, ColorSlider, ColorSwatch, Input, Label, ListBox,
  Select, Slider, Switch, TextArea,
} from '@heroui/react';
import { RotateCcw } from 'lucide-react';
import { DEFAULT_WIDGET_ACCENT } from '@/components/widgets/BuiltinWidgets';
import type { WidgetSettingDescriptor } from '@/components/widgets/registry';

function HelpText({ children }: { children?: string }) {
  return children ? <p className="mt-1.5 text-xs leading-5 text-muted">{children}</p> : null;
}

export function WidgetColorControl({ label, help, value, onChange, onReset }: {
  label: string;
  help?: string;
  value: string;
  onChange: (hex: string) => void;
  onReset?: () => void;
}) {
  return (
    <div>
      <Label>{label}</Label>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <ColorPicker value={value} onChange={(color) => onChange(color.toString('hex'))}>
          <ColorPicker.Trigger>
            <ColorSwatch size="lg" />
            <Label>{value.toUpperCase()}</Label>
          </ColorPicker.Trigger>
          <ColorPicker.Popover className="gap-2">
            <ColorArea
              aria-label="选择颜色"
              className="max-w-full"
              colorSpace="hsb"
              xChannel="saturation"
              yChannel="brightness"
            >
              <ColorArea.Thumb />
            </ColorArea>
            <ColorSlider aria-label="色相" channel="hue" className="gap-1 px-1" colorSpace="hsb">
              <ColorSlider.Track><ColorSlider.Thumb /></ColorSlider.Track>
            </ColorSlider>
          </ColorPicker.Popover>
        </ColorPicker>
        {onReset && (
          <Button size="sm" variant="secondary" onPress={onReset}>
            <RotateCcw size={14} />重置
          </Button>
        )}
      </div>
      <HelpText>{help}</HelpText>
    </div>
  );
}

export function SettingControl({
  descriptor,
  value,
  onChange,
  onReset,
  idPrefix = 'widget-setting',
  required = false,
  fullWidth = false,
}: {
  descriptor: WidgetSettingDescriptor;
  value: unknown;
  onChange: (value: unknown) => void;
  onReset?: () => void;
  idPrefix?: string;
  required?: boolean;
  fullWidth?: boolean;
}) {
  const id = `${idPrefix}-${descriptor.key}`;
  const requiredMark = required ? <span className="ml-0.5 text-danger" aria-hidden="true">*</span> : null;
  const resettable = onReset && descriptor.default !== undefined;
  const resetButton = resettable ? (
    <Button size="sm" variant="ghost" isIconOnly aria-label={`重置${descriptor.label}`} onPress={onReset}>
      <RotateCcw size={13} />
    </Button>
  ) : null;
  const labelRow = (
    <div className="flex min-h-6 items-center justify-between gap-2">
      <Label htmlFor={id}>{descriptor.label}{requiredMark}</Label>
      {resetButton}
    </div>
  );

  switch (descriptor.type) {
    case 'textarea':
      return (
        <div>
          {labelRow}
          <TextArea
            id={id}
            fullWidth
            className="mt-1 min-h-28"
            variant="secondary"
            maxLength={descriptor.maxLength ?? 500}
            placeholder={descriptor.placeholder}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => onChange(event.target.value)}
          />
          <HelpText>{descriptor.help}</HelpText>
        </div>
      );
    case 'switch':
      return (
        <div>
          <Switch
            isSelected={typeof value === 'boolean' ? value : Boolean(descriptor.default)}
            onChange={(checked) => onChange(checked)}
          >
            <Switch.Content>
              <span>
                <span className="block text-sm font-medium">{descriptor.label}{requiredMark}</span>
                {descriptor.help && <span className="block text-xs text-muted">{descriptor.help}</span>}
              </span>
              <Switch.Control><Switch.Thumb /></Switch.Control>
            </Switch.Content>
          </Switch>
        </div>
      );
    case 'number':
      return (
        <div>
          {labelRow}
          <Input
            id={id}
            className="mt-1"
            variant="secondary"
            fullWidth={fullWidth}
            type="number"
            min={descriptor.min}
            max={descriptor.max}
            step={descriptor.step ?? 1}
            value={typeof value === 'number' && Number.isFinite(value) ? String(value) : ''}
            onChange={(event) => onChange(Number(event.target.value))}
          />
          <HelpText>{descriptor.help}</HelpText>
        </div>
      );
    case 'select':
      return (
        <div>
          {labelRow}
          <Select
            aria-label={descriptor.label}
            className="mt-1"
            fullWidth={fullWidth}
            selectedKey={typeof value === 'string' && value ? value : String(descriptor.default ?? descriptor.options?.[0]?.value ?? '')}
            onSelectionChange={(key) => onChange(String(key))}
          >
            <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
            <Select.Popover>
              <ListBox>
                {(descriptor.options ?? []).map((option) => (
                  <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
                    {option.label}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
          <HelpText>{descriptor.help}</HelpText>
        </div>
      );
    case 'slider':
      return (
        <Slider
          minValue={descriptor.min ?? 0}
          maxValue={descriptor.max ?? 100}
          step={descriptor.step ?? 1}
          value={typeof value === 'number' && Number.isFinite(value) ? value : Number(descriptor.default ?? 0)}
          onChange={(next) => onChange(Number(next))}
        >
          <div className="flex items-center justify-between gap-2">
            <Label>{descriptor.label}{requiredMark}</Label>
            <Slider.Output>{({ state }) => `${Math.round(state.values[0])}`}</Slider.Output>
          </div>
          <Slider.Track><Slider.Fill /><Slider.Thumb /></Slider.Track>
          {descriptor.help && <p className="mt-1 text-xs leading-5 text-muted">{descriptor.help}</p>}
        </Slider>
      );
    case 'color':
      return (
        <WidgetColorControl
          label={required ? `${descriptor.label} *` : descriptor.label}
          help={descriptor.help}
          value={typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? value : DEFAULT_WIDGET_ACCENT}
          onChange={(hex) => onChange(hex)}
          onReset={value ? () => onChange('') : undefined}
        />
      );
    case 'date':
      return (
        <div>
          {labelRow}
          <Input
            id={id}
            className="mt-1"
            variant="secondary"
            fullWidth={fullWidth}
            type="date"
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => onChange(event.target.value)}
          />
          <HelpText>{descriptor.help}</HelpText>
        </div>
      );
    default:
      return (
        <div>
          {labelRow}
          <Input
            id={id}
            className="mt-1"
            variant="secondary"
            fullWidth={fullWidth}
            maxLength={descriptor.maxLength ?? 40}
            placeholder={descriptor.placeholder}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => onChange(event.target.value)}
          />
          <HelpText>{descriptor.help}</HelpText>
        </div>
      );
  }
}
