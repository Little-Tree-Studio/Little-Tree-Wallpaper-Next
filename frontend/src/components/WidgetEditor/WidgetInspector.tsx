import {
  Button, Card, Chip, Input, Kbd, Label, ListBox, ScrollShadow, Select, Separator, Slider, Switch, Tabs,
} from '@heroui/react';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal,
  AlignStartVertical, ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Copy, LayoutGrid, Layers,
  MousePointer2, RotateCcw, SlidersHorizontal, Sparkles, Trash2, X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { DisplayResolution, DynamicWidgetInstance } from '@/api/backend';
import type { WidgetDefinition, WidgetSettingDescriptor } from '@/components/widgets/registry';
import { DEFAULT_WIDGET_ACCENT } from '@/components/widgets/BuiltinWidgets';
import { SettingControl, WidgetColorControl } from './SettingControls';
import type { AlignMode } from './useWidgetSceneEditor';

interface WidgetInspectorProps {
  selected: DynamicWidgetInstance | null;
  definition: WidgetDefinition | null;
  minimum: { width: number; height: number };
  index: number;
  settingsSchema: WidgetSettingDescriptor[];
  display: DisplayResolution;
  canRefract: boolean;
  onUpdate: (updates: Partial<DynamicWidgetInstance>, coalesceKey?: string) => void;
  onUpdateSettings: (key: string, value: unknown) => void;
  onResetSettings: () => void;
  onAlign: (mode: AlignMode) => void;
  onMoveLayer: (mode: 'up' | 'down' | 'top' | 'bottom') => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClearSelection: () => void;
}

const ALIGN_ACTIONS: { mode: AlignMode; label: string; icon: typeof AlignStartVertical }[] = [
  { mode: 'left', label: '左对齐', icon: AlignStartVertical },
  { mode: 'center-x', label: '水平居中', icon: AlignCenterVertical },
  { mode: 'right', label: '右对齐', icon: AlignEndVertical },
  { mode: 'top', label: '上对齐', icon: AlignStartHorizontal },
  { mode: 'center-y', label: '垂直居中', icon: AlignCenterHorizontal },
  { mode: 'bottom', label: '下对齐', icon: AlignEndHorizontal },
];

function NumberField({ id, label, value, min, max, hint, onChange }: {
  id: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  hint: string;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="mt-1"
        variant="secondary"
        type="number"
        min={min}
        max={max}
        value={String(Math.round(value))}
        onChange={(event) => onChange(Number(event.target.value) || 0)}
      />
      <p className="mt-1 text-[11px] tabular-nums text-muted">{hint}</p>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{children}</p>;
}

export default function WidgetInspector({
  selected,
  definition,
  minimum,
  index,
  settingsSchema,
  display,
  canRefract,
  onUpdate,
  onUpdateSettings,
  onResetSettings,
  onAlign,
  onMoveLayer,
  onDuplicate,
  onDelete,
  onClearSelection,
}: WidgetInspectorProps) {
  const SelectedIcon = definition?.icon;

  if (!selected) {
    return (
      <Card className="min-h-0 overflow-hidden p-0">
        <Card.Header className="border-b border-border px-4 py-3">
          <Card.Title>组件属性</Card.Title>
          <Card.Description>选择画布中的组件进行编辑</Card.Description>
        </Card.Header>
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-surface-secondary text-muted">
            <MousePointer2 size={22} />
          </span>
          <div>
            <p className="text-sm font-medium">尚未选择组件</p>
            <p className="mt-1 text-xs leading-5 text-muted">在画布中点击任意组件，或从左侧组件库添加一个新的组件。</p>
          </div>
          <div className="w-full rounded-xl border border-border bg-surface-secondary px-3 py-2.5 text-left text-xs leading-5 text-muted">
            <p>· 拖动组件调整位置，拖动控制点缩放</p>
            <p>· 方向键可精细移动，Shift 加速</p>
            <p>· 在左侧「图层」中切换要编辑的组件</p>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card className="min-h-0 overflow-hidden p-0">
      <Card.Header className="border-b border-border px-3 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            {SelectedIcon ? <SelectedIcon size={17} /> : <Layers size={17} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Card.Title className="truncate text-sm">{definition?.label ?? '小组件'}</Card.Title>
              <Chip size="sm" variant="soft">{definition?.pluginId ? '插件' : '内置'}</Chip>
            </div>
            <Card.Description className="truncate">
              图层 {index} · {Math.round(selected.width)}% × {Math.round(selected.height)}%
            </Card.Description>
          </div>
          <Button isIconOnly size="sm" variant="ghost" aria-label="取消选择" onPress={onClearSelection}>
            <X size={16} />
          </Button>
        </div>
      </Card.Header>

      <Tabs defaultSelectedKey="content" className="flex min-h-0 flex-1 flex-col">
        <Tabs.ListContainer className="shrink-0 border-b border-border px-3">
          <Tabs.List aria-label="小组件设置" className="w-full">
            <Tabs.Tab id="content"><SlidersHorizontal size={14} /><span className="text-xs">内容</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="style"><Sparkles size={14} /><span className="text-xs">外观</span><Tabs.Indicator /></Tabs.Tab>
            <Tabs.Tab id="layout"><LayoutGrid size={14} /><span className="text-xs">布局</span><Tabs.Indicator /></Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>

          <Tabs.Panel id="content" className="flex min-h-0 flex-1 flex-col">
            <ScrollShadow className="min-h-0 flex-1 space-y-4 px-3 py-3">
              {settingsSchema.length > 0 ? (
                <>
                  {settingsSchema.map((descriptor) => (
                    <SettingControl
                      key={descriptor.key}
                      descriptor={descriptor}
                      value={selected.settings[descriptor.key]}
                      onChange={(value) => onUpdateSettings(descriptor.key, value)}
                      onReset={descriptor.default !== undefined
                        ? () => onUpdateSettings(descriptor.key, descriptor.default)
                        : undefined}
                    />
                  ))}
                  <Button variant="secondary" size="sm" onPress={onResetSettings}>
                    <RotateCcw size={14} />恢复默认内容
                  </Button>
                </>
              ) : definition?.pluginId ? (
                <p className="rounded-lg bg-surface-secondary p-3 text-xs leading-5 text-muted">
                  该插件小组件没有声明可配置内容，显示内容由插件定义；桌面背景不接收交互，因此小组件不能包含按钮。
                </p>
              ) : (
                <p className="rounded-lg bg-surface-secondary p-3 text-xs leading-5 text-muted">
                  该小组件没有可配置内容。
                </p>
              )}
            </ScrollShadow>
          </Tabs.Panel>

          <Tabs.Panel id="style" className="flex min-h-0 flex-1 flex-col">
            <ScrollShadow className="min-h-0 flex-1 space-y-5 px-3 py-3">
              <section className="space-y-4">
                <SectionTitle>表面材质</SectionTitle>
                <Slider
                  minValue={0}
                  maxValue={100}
                  step={1}
                  value={Math.round((selected.opacity ?? 1) * 100)}
                  onChange={(value) => onUpdate({ opacity: Number(value) / 100 }, 'opacity')}
                >
                  <Label>整体不透明度</Label>
                  <Slider.Output>{({ state }) => `${Math.round(state.values[0])}%`}</Slider.Output>
                  <Slider.Track><Slider.Fill /><Slider.Thumb /></Slider.Track>
                </Slider>
                <Slider
                  minValue={0}
                  maxValue={100}
                  step={1}
                  value={Math.round((selected.background_opacity ?? 1) * 100)}
                  onChange={(value) => onUpdate({ background_opacity: Number(value) / 100 }, 'background-opacity')}
                >
                  <Label>背景不透明度</Label>
                  <Slider.Output>{({ state }) => `${Math.round(state.values[0])}%`}</Slider.Output>
                  <Slider.Track><Slider.Fill /><Slider.Thumb /></Slider.Track>
                  {selected.glass_effect === 'refraction' && (
                    <p className="text-[11px] leading-4 text-muted">折射模式会限制底色浓度，避免遮住透镜边缘。</p>
                  )}
                </Slider>
                <Switch isSelected={selected.background_blur !== false} onChange={(background_blur) => onUpdate({ background_blur })}>
                  <Switch.Content>
                    <span>
                      <span className="block text-sm font-medium">背景模糊</span>
                      <span className="block text-xs text-muted">低背景不透明度下呈现玻璃质感</span>
                    </span>
                    <Switch.Control><Switch.Thumb /></Switch.Control>
                  </Switch.Content>
                </Switch>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Label>玻璃效果</Label>
                    <Chip size="sm" variant="soft">实验</Chip>
                  </div>
                  <Select
                    aria-label="玻璃效果"
                    className="mt-1"
                    selectedKey={selected.glass_effect === 'refraction' ? 'refraction' : 'none'}
                    onSelectionChange={(key) => {
                      if (key === 'refraction') {
                        const nextOpacity = (selected.background_opacity ?? 1) > 0.45 ? 0.28 : selected.background_opacity;
                        onUpdate({ glass_effect: 'refraction', ...(nextOpacity !== selected.background_opacity ? { background_opacity: nextOpacity } : {}) });
                      } else {
                        onUpdate({ glass_effect: 'none' });
                      }
                    }}
                  >
                    <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="none" textValue="磨砂玻璃">磨砂玻璃<ListBox.ItemIndicator /></ListBox.Item>
                        <ListBox.Item id="refraction" textValue="液态折射（实验）" isDisabled={!canRefract}>
                          液态折射（实验）<ListBox.ItemIndicator />
                        </ListBox.Item>
                      </ListBox>
                    </Select.Popover>
                  </Select>
                  <p className={`mt-1.5 text-xs leading-5 ${selected.glass_effect === 'refraction' && !canRefract ? 'text-warning' : 'text-muted'}`}>
                    {canRefract
                      ? '复制静态底图生成位移图，边缘产生真实透镜折射；会增加渲染开销。'
                      : '仅静态图片底图 + Chromium/WebView2 支持；其他情况自动回退磨砂玻璃。'}
                  </p>
                </div>
              </section>

              <Separator />

              <section className="space-y-4">
                <SectionTitle>排版</SectionTitle>
                <div>
                  <Label>表面与文字</Label>
                  <Select
                    aria-label="文字颜色"
                    className="mt-1"
                    selectedKey={selected.text_color === 'dark' ? 'dark' : 'light'}
                    onSelectionChange={(key) => onUpdate({ text_color: key === 'dark' ? 'dark' : 'light' })}
                  >
                    <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="light" textValue="深色玻璃 · 浅色文字">深色玻璃 · 浅色文字<ListBox.ItemIndicator /></ListBox.Item>
                        <ListBox.Item id="dark" textValue="浅色玻璃 · 深色文字">浅色玻璃 · 深色文字<ListBox.ItemIndicator /></ListBox.Item>
                      </ListBox>
                    </Select.Popover>
                  </Select>
                </div>
                <Slider
                  minValue={80}
                  maxValue={160}
                  step={5}
                  value={Math.round((selected.text_scale ?? 1) * 100)}
                  onChange={(value) => onUpdate({ text_scale: Number(value) / 100 }, 'text-scale')}
                >
                  <Label>文字大小</Label>
                  <Slider.Output>{({ state }) => `${Math.round(state.values[0])}%`}</Slider.Output>
                  <Slider.Track><Slider.Fill /><Slider.Thumb /></Slider.Track>
                </Slider>
              </section>

              <Separator />

              <section>
                <SectionTitle>强调色</SectionTitle>
                <div className="mt-3">
                  <WidgetColorControl
                    label="组件强调色"
                    value={/^#[0-9A-Fa-f]{6}$/.test(selected.accent_color ?? '') ? selected.accent_color! : DEFAULT_WIDGET_ACCENT}
                    onChange={(hex) => onUpdate({ accent_color: hex }, 'accent')}
                    onReset={selected.accent_color ? () => onUpdate({ accent_color: '' }) : undefined}
                  />
                </div>
              </section>
            </ScrollShadow>
          </Tabs.Panel>

          <Tabs.Panel id="layout" className="flex min-h-0 flex-1 flex-col">
            <ScrollShadow className="min-h-0 flex-1 space-y-5 px-3 py-3">
              <section className="space-y-3">
                <SectionTitle>位置与尺寸</SectionTitle>
                <div className="grid grid-cols-2 gap-3">
                  <NumberField
                    id="widget-x"
                    label="横向位置"
                    value={selected.x}
                    min={0}
                    max={100}
                    hint={`≈ ${Math.round(display.width * selected.x / 100)} px`}
                    onChange={(value) => onUpdate({ x: value }, 'layout:x')}
                  />
                  <NumberField
                    id="widget-y"
                    label="纵向位置"
                    value={selected.y}
                    min={0}
                    max={100}
                    hint={`≈ ${Math.round(display.height * selected.y / 100)} px`}
                    onChange={(value) => onUpdate({ y: value }, 'layout:y')}
                  />
                  <NumberField
                    id="widget-width"
                    label="宽度"
                    value={selected.width}
                    min={minimum.width}
                    max={100}
                    hint={`≈ ${Math.round(display.width * selected.width / 100)} px`}
                    onChange={(value) => onUpdate({ width: value }, 'layout:width')}
                  />
                  <NumberField
                    id="widget-height"
                    label="高度"
                    value={selected.height}
                    min={minimum.height}
                    max={100}
                    hint={`≈ ${Math.round(display.height * selected.height / 100)} px`}
                    onChange={(value) => onUpdate({ height: value }, 'layout:height')}
                  />
                </div>
              </section>

              <Separator />

              <section className="space-y-2">
                <SectionTitle>快速对齐</SectionTitle>
                <div className="grid grid-cols-2 gap-2">
                  {ALIGN_ACTIONS.map(({ mode, label, icon: Icon }) => (
                    <Button key={mode} size="sm" variant="secondary" onPress={() => onAlign(mode)}>
                      <Icon size={15} /><span>{label}</span>
                    </Button>
                  ))}
                  <Button size="sm" variant="secondary" className="col-span-2" onPress={() => onAlign('fill')}>
                    <LayoutGrid size={15} /><span>铺满桌面</span>
                  </Button>
                </div>
              </section>

              <section className="space-y-2">
                <SectionTitle>图层顺序</SectionTitle>
                <div className="grid grid-cols-4 gap-2">
                  <Button size="sm" variant="secondary" className="h-auto flex-col gap-0.5 py-1.5 text-[10px]" aria-label="置顶" onPress={() => onMoveLayer('top')}><ArrowUpToLine size={14} />置顶</Button>
                  <Button size="sm" variant="secondary" className="h-auto flex-col gap-0.5 py-1.5 text-[10px]" aria-label="上移一层" onPress={() => onMoveLayer('up')}><ArrowUp size={14} />上移</Button>
                  <Button size="sm" variant="secondary" className="h-auto flex-col gap-0.5 py-1.5 text-[10px]" aria-label="下移一层" onPress={() => onMoveLayer('down')}><ArrowDown size={14} />下移</Button>
                  <Button size="sm" variant="secondary" className="h-auto flex-col gap-0.5 py-1.5 text-[10px]" aria-label="置底" onPress={() => onMoveLayer('bottom')}><ArrowDownToLine size={14} />置底</Button>
                </div>
              </section>

              <Separator />

              <div className="grid grid-cols-2 gap-2">
                <Button size="sm" variant="secondary" onPress={onDuplicate}><Copy size={15} />复制组件</Button>
                <Button size="sm" variant="danger" onPress={onDelete}><Trash2 size={15} />删除组件</Button>
              </div>

              <div className="space-y-1.5 rounded-lg bg-surface-secondary px-3 py-2.5 text-[11px] leading-4 text-muted">
                <p className="flex items-center justify-between gap-2">
                  <span>移动</span>
                  <Kbd><Kbd.Content>↑</Kbd.Content><Kbd.Content>↓</Kbd.Content><Kbd.Content>←</Kbd.Content><Kbd.Content>→</Kbd.Content></Kbd>
                </p>
                <p className="flex items-center justify-between gap-2">
                  <span>快速移动</span>
                  <Kbd><Kbd.Abbr keyValue="shift" /><Kbd.Content>方向键</Kbd.Content></Kbd>
                </p>
                <p className="flex items-center justify-between gap-2">
                  <span>复制组件</span>
                  <Kbd><Kbd.Abbr keyValue="ctrl" /><Kbd.Content>D</Kbd.Content></Kbd>
                </p>
                <p className="flex items-center justify-between gap-2">
                  <span>删除组件</span>
                  <Kbd><Kbd.Abbr keyValue="delete" /></Kbd>
                </p>
                <p className="flex items-center justify-between gap-2">
                  <span>撤销操作</span>
                  <Kbd><Kbd.Abbr keyValue="ctrl" /><Kbd.Content>Z</Kbd.Content></Kbd>
                </p>
              </div>
          </ScrollShadow>
          </Tabs.Panel>

      </Tabs>
    </Card>
  );
}
