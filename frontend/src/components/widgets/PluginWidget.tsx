import { useEffect, useMemo, useRef, useState } from 'react';
import { Puzzle, RefreshCw } from 'lucide-react';
import type { DynamicWidgetInstance } from '@/api/backend';
import type { BoundPluginContribution, PluginBlock, PluginWidgetContribution } from '@/types';
import { usePlugins } from '@/plugins/context';
import PluginRenderer from '@/plugins/PluginRenderer';
import { parsePluginWidgetRefreshResult, sanitizeWidgetBlocks } from '@/plugins/pluginWidgetSanitize';
import { WidgetSurface } from './BuiltinWidgets';
import { defaultSettings, pluginWidgetSettings } from './registry';

export { sanitizeWidgetBlocks };

function cleanSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (typeof value === 'string' || typeof value === 'boolean') cleaned[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) cleaned[key] = value;
  }
  return cleaned;
}

function asPlainObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

interface PluginWidgetProps {
  widget: DynamicWidgetInstance;
  definition: BoundPluginContribution<PluginWidgetContribution>;
  editing?: boolean;
}

export default function PluginWidget({ widget, definition, editing = false }: PluginWidgetProps) {
  const { invoke } = usePlugins();
  const refresh = definition.refresh ?? null;
  const settings = cleanSettings(widget.settings);
  const settingsKey = JSON.stringify(settings);
  const payloadKey = JSON.stringify(refresh?.payload ?? null);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [dynamicBlocks, setDynamicBlocks] = useState<PluginBlock[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const runRef = useRef(0);
  const invokeRef = useRef(invoke);
  const settingsRef = useRef(settings);

  useEffect(() => { invokeRef.current = invoke; }, [invoke]);
  useEffect(() => { settingsRef.current = settings; });

  useEffect(() => {
    if (!refresh?.action) {
      setData(null);
      setDynamicBlocks(null);
      setError(null);
      setIsRefreshing(false);
      return undefined;
    }
    const runId = ++runRef.current;
    let disposed = false;
    const run = async () => {
      setIsRefreshing(true);
      try {
        const payloadBase = asPlainObject(refresh.payload) ?? {};
        const operation = await invokeRef.current(definition.pluginId, refresh.action, { ...payloadBase, settings: settingsRef.current });
        if (disposed || runRef.current !== runId) return;
        if (operation.error || operation.status === 'error') {
          throw new Error(operation.error || '插件刷新动作失败');
        }
        setError(null);
        const outcome = parsePluginWidgetRefreshResult(operation.result);
        if (outcome) {
          setDynamicBlocks(outcome.blocks);
          setData(outcome.data);
        }
      } catch (reason) {
        if (!disposed && runRef.current === runId) {
          setError(reason instanceof Error ? reason.message : '插件小组件刷新失败');
        }
      } finally {
        if (!disposed && runRef.current === runId) setIsRefreshing(false);
      }
    };
    void run();
    const interval = Math.max(15, Math.min(86_400, Math.round(refresh.interval_seconds) || 300));
    const timer = window.setInterval(() => void run(), interval * 1000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [definition.pluginId, refresh?.action, refresh?.interval_seconds, payloadKey, settingsKey]);

  const descriptors = pluginWidgetSettings(definition);
  const context = useMemo(() => ({
    ...defaultSettings(descriptors),
    ...cleanSettings(widget.settings),
    ...(data ?? {}),
  }), [descriptors, settingsKey, data]);
  const blocks = dynamicBlocks ?? definition.blocks;

  return (
    <WidgetSurface widget={widget}>
      <div className="flex shrink-0 items-center justify-between gap-[0.6em] px-[1.05em] pb-[0.5em] pt-[0.9em]">
        <div className="flex min-w-0 items-center gap-[0.55em]">
          <span
            className="flex size-[1.65em] shrink-0 items-center justify-center rounded-[0.55em]"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--widget-accent) 17%, transparent)',
              color: 'var(--widget-accent)',
            }}
          >
            <Puzzle size="0.88em" strokeWidth={2.2} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[0.82em] font-semibold leading-tight">{definition.label}</p>
            <p className="widget-muted truncate text-[0.62em] leading-tight">{definition.plugin.name}</p>
          </div>
        </div>
        {editing && refresh?.action && (
          <span
            className={`flex shrink-0 items-center gap-[0.3em] rounded-full px-[0.5em] py-[0.18em] text-[0.6em] font-semibold ${error ? 'bg-red-500/15 text-red-500' : 'widget-muted'}`}
            style={error ? undefined : { backgroundColor: 'var(--widget-track)' }}
          >
            <RefreshCw size="0.9em" className={isRefreshing ? 'animate-spin' : ''} />
            {isRefreshing ? '更新中' : error ? '失败' : '同步'}
          </span>
        )}
      </div>
      <div
        data-plugin-id={definition.pluginId}
        className="relative min-h-0 flex-1 overflow-auto px-[1.05em] pb-[1em] text-[0.9em] leading-snug"
      >
        <PluginRenderer
          pluginId={definition.pluginId}
          pluginName={definition.plugin.name}
          packageHash={definition.packageHash}
          blocks={blocks}
          context={context}
          dense
        />
      </div>
      {editing && error && (
        <div className="pointer-events-none shrink-0 bg-red-600/85 px-[0.8em] py-[0.35em] text-[0.68em] font-medium text-white">
          刷新失败：{error}
        </div>
      )}
    </WidgetSurface>
  );
}
