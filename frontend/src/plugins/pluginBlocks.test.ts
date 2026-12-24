import { describe, expect, it } from 'vitest';
import type { PluginFormFieldDescriptor } from '@/types';
import { initialPluginFormValues, validatePluginFormValues } from './pluginForm';
import { parsePluginWidgetRefreshResult, sanitizeWidgetBlocks } from './pluginWidgetSanitize';

const fields: PluginFormFieldDescriptor[] = [
  { key: 'name', label: 'Name', type: 'text', required: true, maxLength: 4 },
  {
    key: 'mode',
    label: 'Mode',
    type: 'select',
    required: true,
    options: [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ],
  },
  { key: 'count', label: 'Count', type: 'number', min: 1, max: 5 },
  { key: 'level', label: 'Level', type: 'slider', min: 2, max: 10 },
  { key: 'enabled', label: 'Enabled', type: 'switch', default: true },
  { key: 'accent', label: 'Accent', type: 'color' },
  { key: 'day', label: 'Day', type: 'date' },
];

describe('plugin form helpers', () => {
  it('builds initial values from defaults and control types', () => {
    expect(initialPluginFormValues(fields)).toEqual({
      name: '',
      mode: 'a',
      level: 2,
      enabled: true,
      accent: '#86b6ff',
      day: '',
    });
  });

  it('validates required, numeric, select, color, date, and text fields', () => {
    const values = initialPluginFormValues(fields);

    expect(validatePluginFormValues(fields, values)).toBe('Name不能为空');
    expect(validatePluginFormValues(fields, { ...values, name: 'ok' })).toBeNull();
    expect(validatePluginFormValues(fields, { ...values, name: 'ok', count: 0 })).toBe('Count不能小于 1');
    expect(validatePluginFormValues(fields, { ...values, name: 'ok', count: 6 })).toBe('Count不能大于 5');
    expect(validatePluginFormValues(fields, { ...values, name: 'ok', mode: 'c' })).toBe('Mode的选项无效');
    expect(validatePluginFormValues(fields, { ...values, name: 'ok', accent: 'red' })).toBe(
      'Accent必须是 #RRGGBB 颜色',
    );
    expect(validatePluginFormValues(fields, { ...values, name: 'ok', day: '2026/12/24' })).toBe('Day日期格式无效');
    expect(validatePluginFormValues(fields, { ...values, name: 'toolong' })).toBe('Name不能超过 4 个字符');
  });
});

describe('plugin widget block sanitizer', () => {
  it('keeps static rich blocks and removes interactive blocks at every depth', () => {
    const blocks = sanitizeWidgetBlocks([
      { type: 'alert', text: 'Notice', tone: 'info' },
      { type: 'button', label: 'Run', action: 'run' },
      { type: 'form', action: 'save', fields: [] },
      {
        type: 'card',
        title: 'Card',
        blocks: [
          { type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [{ a: 1 }] },
          { type: 'form', action: 'nested', fields: [] },
          {
            type: 'columns',
            blocks: Array.from({ length: 8 }, (_, index) => ({ type: 'text', text: `col-${index}` })),
          },
        ],
      },
    ]);

    expect(blocks.map((block) => block.type)).toEqual(['alert', 'card']);
    const card = blocks[1];
    expect(card.type).toBe('card');
    if (card.type !== 'card') return;
    expect(card.blocks.map((block) => block.type)).toEqual(['table', 'columns']);
    const columns = card.blocks[1];
    expect(columns.type).toBe('columns');
    if (columns.type !== 'columns') return;
    expect(columns.blocks).toHaveLength(6);
  });

  it('normalizes widget refresh results with wrapped data, blocks, and flat objects', () => {
    expect(parsePluginWidgetRefreshResult({ data: { temperature: 24 } })).toEqual({
      blocks: null,
      data: { temperature: 24 },
    });
    expect(parsePluginWidgetRefreshResult({ temperature: 24 })).toEqual({
      blocks: null,
      data: { temperature: 24 },
    });
    expect(parsePluginWidgetRefreshResult([
      { type: 'alert', text: 'Updated' },
      { type: 'form', action: 'save', fields: [] },
    ])).toEqual({
      blocks: [{ type: 'alert', text: 'Updated' }],
      data: null,
    });
    expect(parsePluginWidgetRefreshResult({
      blocks: [{ type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [] }],
      data: { temperature: 24 },
    })).toEqual({
      blocks: [{ type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [] }],
      data: { temperature: 24 },
    });
    expect(parsePluginWidgetRefreshResult(null)).toBeNull();
    expect(parsePluginWidgetRefreshResult('text')).toBeNull();
  });

  it('caps the total number of nested blocks', () => {
    const many = Array.from({ length: 70 }, (_, index) => ({ type: 'text', text: `line-${index}` }));
    expect(sanitizeWidgetBlocks(many)).toHaveLength(64);

    const nested = sanitizeWidgetBlocks([
      { type: 'columns', blocks: Array.from({ length: 6 }, () => ({ type: 'columns', blocks: many })) },
    ]);
    let count = 0;
    const walk = (items: unknown[]) => {
      for (const item of items) {
        count += 1;
        if (item && typeof item === 'object' && 'blocks' in item && Array.isArray(item.blocks)) walk(item.blocks);
      }
    };
    walk(nested);
    expect(count).toBeLessThanOrEqual(64);
  });
});
