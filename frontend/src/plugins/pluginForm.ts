import { DEFAULT_WIDGET_ACCENT } from '@/components/widgets/BuiltinWidgets';
import type { PluginFormFieldDescriptor } from '@/types';

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function initialPluginFormValues(fields: PluginFormFieldDescriptor[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.default !== undefined) {
      values[field.key] = field.default;
      continue;
    }
    switch (field.type) {
      case 'switch':
        values[field.key] = false;
        break;
      case 'slider':
        values[field.key] = typeof field.min === 'number' ? field.min : 0;
        break;
      case 'select':
        values[field.key] = field.options?.[0]?.value ?? '';
        break;
      case 'color':
        values[field.key] = DEFAULT_WIDGET_ACCENT;
        break;
      case 'number':
        break;
      default:
        values[field.key] = '';
    }
  }
  return values;
}

export function validatePluginFormValues(
  fields: PluginFormFieldDescriptor[],
  values: Record<string, unknown>,
): string | null {
  for (const field of fields) {
    const value = values[field.key];
    if (field.required && field.type !== 'switch') {
      if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
        return `${field.label}不能为空`;
      }
    }
    if (value === undefined || value === null) continue;
    if (field.type === 'number' || field.type === 'slider') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${field.label}必须是数字`;
      if (typeof field.min === 'number' && value < field.min) return `${field.label}不能小于 ${field.min}`;
      if (typeof field.max === 'number' && value > field.max) return `${field.label}不能大于 ${field.max}`;
      continue;
    }
    if (field.type === 'switch') {
      if (typeof value !== 'boolean') return `${field.label}必须为开关值`;
      continue;
    }
    if (typeof value !== 'string') return `${field.label}必须是文本`;
    if (field.type === 'select') {
      if (!field.options?.some((option) => option.value === value)) return `${field.label}的选项无效`;
      continue;
    }
    if (field.type === 'color') {
      if (!HEX_COLOR_PATTERN.test(value)) return `${field.label}必须是 #RRGGBB 颜色`;
      continue;
    }
    if (field.type === 'date') {
      if (value && !DATE_PATTERN.test(value)) return `${field.label}日期格式无效`;
      continue;
    }
    if (typeof field.maxLength === 'number' && value.length > field.maxLength) {
      return `${field.label}不能超过 ${field.maxLength} 个字符`;
    }
  }
  return null;
}
