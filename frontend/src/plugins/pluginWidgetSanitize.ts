import type { PluginBlock } from '@/types';

const WIDGET_BLOCK_TYPES = new Set([
  'heading',
  'text',
  'image',
  'card',
  'divider',
  'metric',
  'progress',
  'time',
  'badge',
  'rows',
  'columns',
  'alert',
  'table',
]);

const MAX_WIDGET_BLOCKS = 64;
const MAX_WIDGET_BLOCK_DEPTH = 3;

interface SanitizeState {
  count: number;
}

function sanitizeList(value: unknown, depth: number, state: SanitizeState): PluginBlock[] {
  if (!Array.isArray(value) || depth > MAX_WIDGET_BLOCK_DEPTH) return [];
  const result: PluginBlock[] = [];
  for (const entry of value) {
    if (state.count >= MAX_WIDGET_BLOCKS) break;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry) || !('type' in entry)) continue;
    if (typeof entry.type !== 'string' || !WIDGET_BLOCK_TYPES.has(entry.type)) continue;
    state.count += 1;
    const block: Record<string, unknown> = { ...entry };
    if ((entry.type === 'card' || entry.type === 'columns') && 'blocks' in entry) {
      const rawChildren = Array.isArray(entry.blocks) ? entry.blocks : [];
      const limited = entry.type === 'columns' ? rawChildren.slice(0, 6) : rawChildren;
      block.blocks = sanitizeList(limited, depth + 1, state);
    }
    // Runtime-boundary sanitizer: only allowlisted block discriminants reach the renderer.
    const sanitized = block as unknown as PluginBlock;
    result.push(sanitized);
  }
  return result;
}

export function sanitizeWidgetBlocks(value: unknown, depth = 0): PluginBlock[] {
  return sanitizeList(value, depth, { count: 0 });
}

export interface PluginWidgetRefreshOutcome {
  blocks: PluginBlock[] | null;
  data: Record<string, unknown> | null;
}

export function parsePluginWidgetRefreshResult(result: unknown): PluginWidgetRefreshOutcome | null {
  if (Array.isArray(result)) {
    return { blocks: sanitizeWidgetBlocks(result), data: null };
  }
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return null;
  if ('data' in result && typeof result.data === 'object' && result.data !== null && !Array.isArray(result.data)) {
    const data = Object.fromEntries(Object.entries(result.data));
    const blocks = 'blocks' in result && Array.isArray(result.blocks)
      ? sanitizeWidgetBlocks(result.blocks)
      : null;
    return { blocks, data };
  }
  const record: Record<string, unknown> = { ...result };
  const blocks = 'blocks' in result && Array.isArray(result.blocks)
    ? sanitizeWidgetBlocks(result.blocks)
    : null;
  return { blocks, data: record };
}
