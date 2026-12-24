import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  CalendarClock, CalendarDays, Clock3, Gauge, MoonStar, PackageOpen, Quote, StickyNote, Sunrise, TrendingUp,
} from 'lucide-react';
import type { DynamicWidgetInstance } from '@/api/backend';
import { LiquidGlassFilter, useLiquidGlass } from './LiquidGlass';

export const DEFAULT_WIDGET_ACCENT = '#86b6ff';

export interface WidgetVisual {
  textColor: 'light' | 'dark';
  accent: string;
  scale: number;
}

export function widgetVisual(widget: DynamicWidgetInstance): WidgetVisual {
  const scale = Math.max(0.8, Math.min(1.6, typeof widget.text_scale === 'number' && Number.isFinite(widget.text_scale) ? widget.text_scale : 1));
  const textColor = widget.text_color === 'dark' ? 'dark' : 'light';
  const accent = typeof widget.accent_color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(widget.accent_color) ? widget.accent_color : DEFAULT_WIDGET_ACCENT;
  return { textColor, accent, scale };
}

export function stringSetting(widget: DynamicWidgetInstance, key: string, fallback: string): string {
  const value = widget.settings[key];
  return typeof value === 'string' ? value : fallback;
}

export function booleanSetting(widget: DynamicWidgetInstance, key: string, fallback: boolean): boolean {
  const value = widget.settings[key];
  return typeof value === 'boolean' ? value : fallback;
}

export function numberSetting(widget: DynamicWidgetInstance, key: string, fallback: number): number {
  const value = widget.settings[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

interface WidgetSurfaceProps {
  widget: DynamicWidgetInstance;
  children: ReactNode;
  className?: string;
}

const SURFACE_TONES = {
  light: {
    foreground: '#18181b',
    muted: 'rgb(24 24 27 / 0.56)',
    border: 'rgb(15 23 42 / 0.10)',
    base: 'rgb(252 252 254)',
    baseEnd: 'rgb(241 242 247)',
    track: 'rgb(15 23 42 / 0.09)',
  },
  dark: {
    foreground: '#f8fafc',
    muted: 'rgb(248 250 252 / 0.62)',
    border: 'rgb(255 255 255 / 0.14)',
    base: 'rgb(20 25 36)',
    baseEnd: 'rgb(9 12 19)',
    track: 'rgb(255 255 255 / 0.14)',
  },
} as const;

/**
 * Shared material for every desktop widget. One surface, one type scale,
 * one accent channel — individual widgets only choose their composition.
 */
export function WidgetSurface({ widget, children, className = '' }: WidgetSurfaceProps) {
  const visual = widgetVisual(widget);
  const tone = visual.textColor === 'dark' ? SURFACE_TONES.light : SURFACE_TONES.dark;
  const opacity = Math.max(0, Math.min(1, widget.background_opacity ?? 1));
  const lens = useLiquidGlass(widget, visual.scale);
  const refraction = lens !== null;
  const transparent = opacity <= 0.01 && !refraction;
  const blur = widget.background_blur === false ? 'none' : 'blur(28px) saturate(1.25)';
  const percent = Math.round(opacity * 100);
  const tintPercent = refraction ? Math.round(Math.min(0.4, 0.06 + opacity * 0.3) * 100) : percent;
  const tintGradient = `linear-gradient(155deg, color-mix(in srgb, ${tone.base} ${tintPercent}%, transparent) 0%, color-mix(in srgb, ${tone.baseEnd} ${tintPercent}%, transparent) 100%)`;
  const borderColor = transparent ? 'transparent' : refraction
    ? (visual.textColor === 'dark' ? 'rgb(255 255 255 / 0.78)' : 'rgb(255 255 255 / 0.3)')
    : tone.border;
  const style = {
    fontSize: `${16 * visual.scale}px`,
    color: tone.foreground,
    borderColor,
    backgroundImage: transparent || refraction ? undefined : tintGradient,
    backdropFilter: transparent || refraction ? 'none' : blur,
    WebkitBackdropFilter: transparent || refraction ? 'none' : blur,
    boxShadow: transparent ? 'none' : undefined,
    ['--widget-accent' as string]: visual.accent,
    ['--widget-muted' as string]: tone.muted,
    ['--widget-border' as string]: tone.border,
    ['--widget-track' as string]: tone.track,
  } as CSSProperties;

  return (
    <div
      data-tone={visual.textColor === 'dark' ? 'light' : 'dark'}
      data-glass={refraction ? 'refraction' : 'frost'}
      className={`widget-surface relative size-full overflow-hidden rounded-[1.4em] border ${transparent ? 'border-transparent shadow-none' : 'shadow-[0_22px_60px_-28px_rgb(0_0_0/0.75)]'}`}
      style={style}
    >
      {refraction && lens && (
        <>
          <div aria-hidden="true" className="pointer-events-none absolute" style={lens.copyStyle} />
          <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ backgroundImage: tintGradient }} />
          <LiquidGlassFilter lens={lens} blur={widget.background_blur !== false} />
        </>
      )}
      {!transparent && (
        <>
          <span aria-hidden="true" className="widget-surface__glow" />
          <span aria-hidden="true" className="widget-surface__edge" />
        </>
      )}
      <div className={`relative z-[1] flex size-full min-h-0 flex-col ${className}`}>
        {children}
      </div>
    </div>
  );
}

function AccentIcon({ icon: Icon, size = 1.65 }: { icon: LucideIcon; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[0.55em]"
      style={{
        width: `${size}em`,
        height: `${size}em`,
        backgroundColor: 'color-mix(in srgb, var(--widget-accent) 17%, transparent)',
        color: 'var(--widget-accent)',
      }}
    >
      <Icon size="0.88em" strokeWidth={2.2} />
    </span>
  );
}

function WidgetHeader({ icon, label, trailing }: { icon: LucideIcon; label: string; trailing?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-[0.6em]">
      <div className="flex min-w-0 items-center gap-[0.55em]">
        <AccentIcon icon={icon} />
        <span className="widget-muted truncate text-[0.72em] font-semibold uppercase tracking-[0.14em]">{label}</span>
      </div>
      {trailing}
    </div>
  );
}

function useNow(active: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return undefined;
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function ClockWidget({ widget }: { widget: DynamicWidgetInstance }) {
  const now = useNow(true);
  const label = stringSetting(widget, 'label', '') || '本地时间';
  const showDate = booleanSetting(widget, 'showDate', true);
  const showSeconds = booleanSetting(widget, 'showSeconds', false);
  const use24Hour = booleanSetting(widget, 'use24Hour', true);
  const localized = now.toLocaleTimeString(use24Hour ? 'zh-CN' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: !use24Hour,
  });
  const [clock, meridiem] = use24Hour ? [localized, ''] : localized.split(' ');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return (
    <WidgetSurface widget={widget} className="justify-between px-[1.15em] py-[1.05em]">
      <WidgetHeader
        icon={Clock3}
        label={label}
        trailing={<span className="flex items-center gap-[0.35em] text-[0.62em] font-semibold uppercase tracking-[0.16em]" style={{ color: 'var(--widget-accent)' }}><span className="widget-live-dot size-[0.42em] rounded-full bg-current" />Live</span>}
      />
      <div className="flex items-end justify-between gap-[0.8em]">
        <div className="flex min-w-0 items-baseline gap-[0.16em]">
          <span className="truncate text-[3.05em] font-semibold leading-[0.9] tracking-[-0.055em] tabular-nums">{clock}</span>
          {showSeconds && <span className="text-[0.98em] font-medium tabular-nums" style={{ color: 'var(--widget-accent)' }}>:{seconds}</span>}
          {meridiem && <span className="widget-muted pb-[0.24em] text-[0.7em] font-semibold uppercase tracking-[0.1em]">{meridiem}</span>}
        </div>
        {showDate && (
          <div className="shrink-0 text-right text-[0.76em] leading-[1.4]">
            <p className="font-semibold">{now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}</p>
            <p className="widget-muted">{now.toLocaleDateString('zh-CN', { weekday: 'long' })}</p>
          </div>
        )}
      </div>
      <span
        aria-hidden="true"
        className="mt-[0.7em] h-px w-full"
        style={{ backgroundImage: 'linear-gradient(90deg, color-mix(in srgb, var(--widget-accent) 60%, transparent), transparent)' }}
      />
    </WidgetSurface>
  );
}

function DateWidget({ widget }: { widget: DynamicWidgetInstance }) {
  const now = useNow(true);
  const title = stringSetting(widget, 'title', '');
  const showWeekday = booleanSetting(widget, 'showWeekday', true);
  const month = now.getMonth() + 1;
  return (
    <WidgetSurface widget={widget} className="justify-between px-[1.05em] py-[1em]">
      <WidgetHeader icon={CalendarDays} label={title || `${now.getFullYear()} 年`} />
      <div className="flex items-center justify-between gap-[0.7em]">
        <span className="text-[3.7em] font-semibold leading-none tracking-[-0.065em] tabular-nums" style={{ color: 'var(--widget-accent)' }}>
          {now.getDate()}
        </span>
        <div className="min-w-0 text-right">
          <p className="text-[0.88em] font-semibold">{month} 月</p>
          {showWeekday && <p className="widget-muted text-[0.78em]">{now.toLocaleDateString('zh-CN', { weekday: 'long' })}</p>}
          <span
            className="mt-[0.5em] inline-flex rounded-full px-[0.6em] py-[0.16em] text-[0.62em] font-semibold tracking-[0.08em]"
            style={{ backgroundColor: 'color-mix(in srgb, var(--widget-accent) 15%, transparent)', color: 'var(--widget-accent)' }}
          >
            {String(month).padStart(2, '0')} / {String(now.getDate()).padStart(2, '0')}
          </span>
        </div>
      </div>
    </WidgetSurface>
  );
}

function NoteWidget({ widget }: { widget: DynamicWidgetInstance }) {
  const title = stringSetting(widget, 'title', '便笺');
  const content = stringSetting(widget, 'content', '今天也要记得看看喜欢的风景。');
  return (
    <WidgetSurface widget={widget} className="justify-between px-[1.1em] py-[1em]">
      <span aria-hidden="true" className="absolute inset-y-[1em] left-0 w-[0.18em] rounded-r-full" style={{ backgroundColor: 'var(--widget-accent)' }} />
      <div className="flex items-center justify-between gap-[0.6em]">
        <div className="flex min-w-0 items-center gap-[0.5em]">
          <span className="size-[0.5em] shrink-0 rounded-full" style={{ backgroundColor: 'var(--widget-accent)' }} />
          <span className="truncate text-[0.82em] font-semibold">{title}</span>
        </div>
        <StickyNote size="0.95em" className="widget-muted shrink-0" />
      </div>
      <p className="mt-[0.65em] line-clamp-6 min-h-0 flex-1 whitespace-pre-wrap text-[0.88em] leading-[1.65]">{content}</p>
    </WidgetSurface>
  );
}

function StatusWidget({ widget }: { widget: DynamicWidgetInstance }) {
  const title = stringSetting(widget, 'title', '动态服务');
  const subtitle = stringSetting(widget, 'subtitle', '场景正在运行');
  return (
    <WidgetSurface widget={widget} className="justify-between px-[1.1em] py-[1em]">
      <WidgetHeader
        icon={Gauge}
        label="运行状态"
        trailing={<span className="flex items-center gap-[0.35em] text-[0.62em] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--widget-accent)' }}><span className="widget-live-dot size-[0.42em] rounded-full bg-current" />Live</span>}
      />
      <div className="flex items-center gap-[0.85em]">
        <span className="relative flex size-[2.55em] shrink-0 items-center justify-center rounded-[0.85em]" style={{ backgroundColor: 'color-mix(in srgb, var(--widget-accent) 16%, transparent)', color: 'var(--widget-accent)' }}>
          <Gauge size="1.3em" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[1.05em] font-semibold leading-tight">{title}</p>
          <p className="widget-muted mt-[0.18em] truncate text-[0.8em]">{subtitle}</p>
        </div>
      </div>
      <div className="mt-[0.9em] h-[0.2em] overflow-hidden rounded-full" style={{ backgroundColor: 'var(--widget-track)' }}>
        <div className="widget-status-sweep h-full w-1/3 rounded-full" style={{ backgroundColor: 'var(--widget-accent)' }} />
      </div>
    </WidgetSurface>
  );
}

function GreetingWidget({ widget }: { widget: DynamicWidgetInstance }) {
  const now = useNow(true);
  const hour = now.getHours();
  const period = hour < 6 ? '夜间' : hour < 11 ? '早晨' : hour < 14 ? '午间' : hour < 18 ? '下午' : '夜晚';
  const title = stringSetting(widget, 'title', '') || (hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好');
  const subtitle = stringSetting(widget, 'subtitle', '愿今天也有好风景');
  const GreetingIcon = hour >= 6 && hour < 18 ? Sunrise : MoonStar;
  return (
    <WidgetSurface widget={widget} className="justify-end px-[1.2em] py-[1.1em]">
      <span
        className="absolute right-[1.05em] top-[1.05em] flex size-[2.45em] items-center justify-center rounded-full"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--widget-accent) 16%, transparent)',
          color: 'var(--widget-accent)',
          boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--widget-accent) 28%, transparent)',
        }}
      >
        <GreetingIcon size="1.18em" />
      </span>
      <span className="widget-muted text-[0.7em] font-semibold uppercase tracking-[0.16em]">{period}</span>
      <p className="mt-[0.35em] pr-[2.8em] text-[1.85em] font-semibold leading-[1.12] tracking-[-0.035em]">{title}</p>
      <p className="widget-muted mt-[0.35em] truncate text-[0.85em]">{subtitle}</p>
    </WidgetSurface>
  );
}

function CountdownWidget({ widget }: { widget: DynamicWidgetInstance }) {
  const now = useNow(true);
  const title = stringSetting(widget, 'title', '倒计时');
  const target = stringSetting(widget, 'target', '');
  const targetParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(target);
  const targetDate = targetParts ? new Date(Number(targetParts[1]), Number(targetParts[2]) - 1, Number(targetParts[3])) : null;
  const validTarget = Boolean(targetDate
    && targetDate.getFullYear() === Number(targetParts?.[1])
    && targetDate.getMonth() === Number(targetParts?.[2]) - 1
    && targetDate.getDate() === Number(targetParts?.[3]));
  const todayIndex = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000;
  const targetIndex = validTarget && targetDate ? Date.UTC(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate()) / 86_400_000 : null;
  const days = targetIndex === null ? null : Math.max(0, targetIndex - todayIndex);
  const completed = targetIndex !== null && targetIndex <= todayIndex;
  return (
    <WidgetSurface widget={widget} className="justify-between px-[1.1em] py-[1em]">
      <WidgetHeader icon={CalendarClock} label={title} />
      <div>
        <div className="flex items-end gap-[0.28em]">
          <span
            className="text-[3.25em] font-semibold leading-none tracking-[-0.06em] tabular-nums"
            style={{ color: completed ? undefined : 'var(--widget-accent)' }}
          >
            {completed ? '✓' : days ?? '--'}
          </span>
          {!completed && days !== null && <span className="widget-muted pb-[0.32em] text-[0.84em] font-medium">天</span>}
        </div>
        <p className="widget-muted mt-[0.45em] truncate text-[0.74em]">
          {completed
            ? stringSetting(widget, 'completeText', '时间到了')
            : validTarget && targetDate
              ? targetDate.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
              : '请在右侧设置目标日期'}
        </p>
      </div>
    </WidgetSurface>
  );
}

function QuoteWidget({ widget }: { widget: DynamicWidgetInstance }) {
  const quote = stringSetting(widget, 'quote', '慢一点，也没关系。');
  const author = stringSetting(widget, 'author', '');
  return (
    <WidgetSurface widget={widget} className="justify-between px-[1.2em] py-[1.05em]">
      <Quote
        aria-hidden="true"
        size="3.4em"
        className="absolute -right-[0.12em] -top-[0.42em] opacity-[0.06]"
        fill="currentColor"
        strokeWidth={0}
      />
      <span className="widget-muted text-[0.68em] font-semibold uppercase tracking-[0.18em]">每日一句</span>
      <blockquote className="relative line-clamp-5 font-serif text-[1.15em] font-medium italic leading-[1.72] tracking-[-0.01em]">
        {quote}
      </blockquote>
      <div className="mt-[0.8em] flex min-w-0 items-center gap-[0.55em]">
        <span className="h-[0.12em] w-[1.5em] shrink-0 rounded-full" style={{ backgroundColor: 'var(--widget-accent)' }} />
        <p className="widget-muted truncate text-[0.7em] font-semibold uppercase tracking-[0.14em]">{author || 'Daily note'}</p>
      </div>
    </WidgetSurface>
  );
}

function ProgressWidget({ widget }: { widget: DynamicWidgetInstance }) {
  const title = stringSetting(widget, 'title', '本周进度');
  const value = Math.max(0, Math.min(100, numberSetting(widget, 'value', 50)));
  const unit = stringSetting(widget, 'unit', '%');
  const segments = 16;
  const filled = Math.round((value / 100) * segments);
  return (
    <WidgetSurface widget={widget} className="justify-between px-[1.1em] py-[1em]">
      <WidgetHeader
        icon={TrendingUp}
        label={title}
        trailing={<span className="widget-muted text-[0.68em] font-semibold tabular-nums">{Math.round(value)}{unit}</span>}
      />
      <div>
        <div className="flex items-end gap-[0.25em]">
          <span className="text-[2.6em] font-semibold leading-none tracking-[-0.05em] tabular-nums">{Math.round(value)}</span>
          <span className="widget-muted pb-[0.26em] text-[0.78em] font-medium">{unit}</span>
        </div>
        <div className="mt-[0.65em] flex gap-[0.16em]">
          {Array.from({ length: segments }, (_, index) => (
            <span
              key={index}
              className="h-[0.5em] flex-1 rounded-full transition-colors duration-300"
              style={{ backgroundColor: index < filled ? 'var(--widget-accent)' : 'var(--widget-track)' }}
            />
          ))}
        </div>
      </div>
    </WidgetSurface>
  );
}

export function BuiltinWidget({ widget }: { widget: DynamicWidgetInstance }) {
  switch (widget.type) {
    case 'builtin:clock': return <ClockWidget widget={widget} />;
    case 'builtin:date': return <DateWidget widget={widget} />;
    case 'builtin:note': return <NoteWidget widget={widget} />;
    case 'builtin:status': return <StatusWidget widget={widget} />;
    case 'builtin:greeting': return <GreetingWidget widget={widget} />;
    case 'builtin:countdown': return <CountdownWidget widget={widget} />;
    case 'builtin:quote': return <QuoteWidget widget={widget} />;
    case 'builtin:progress': return <ProgressWidget widget={widget} />;
    default:
      return (
        <WidgetSurface widget={widget} className="items-center justify-center gap-[0.55em] px-[1.1em] text-center">
          <PackageOpen size="1.5em" className="widget-muted" />
          <span className="widget-muted text-[0.82em]">未知小组件：{widget.type}</span>
        </WidgetSurface>
      );
  }
}
