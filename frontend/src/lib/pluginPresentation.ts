import type { Plugin, PluginPermission } from '@/types';

export const PLUGIN_PERMISSION_LABELS: Record<PluginPermission, string> = {
  'ui.announcements': '提供插件公告',
  'ui.buttons': '添加界面按钮',
  'ui.global_style': '修改全局样式',
  'ui.home_cards': '添加主页卡片',
  'ui.navigation': '添加侧栏导航',
  'ui.overlay': '显示全局悬浮层',
  'ui.pages': '添加插件页面',
  'ui.resource_pages': '添加资源页签',
  'ui.theme': '覆盖界面主题变量',
  'ui.widgets': '添加桌面小组件',
};

export const ELEVATED_PLUGIN_PERMISSIONS: Partial<Record<PluginPermission, true>> = {
  'ui.global_style': true,
  'ui.overlay': true,
  'ui.theme': true,
};

export function isPluginError(plugin: Plugin): boolean {
  return Boolean(plugin.error) || plugin.state === 'error' || plugin.status === 'error';
}

export function pluginStatusLabel(plugin: Plugin): string {
  if (isPluginError(plugin)) return '异常';
  if (plugin.status === 'started') return '运行中';
  if (!plugin.enabled) return '已停用';
  return '已启用';
}

export function pluginStatusColor(plugin: Plugin): 'success' | 'danger' | 'default' | 'warning' {
  if (isPluginError(plugin)) return 'danger';
  if (plugin.status === 'started') return 'success';
  if (!plugin.enabled) return 'default';
  return 'warning';
}

export function formatPluginDateTime(value?: string | null): string {
  if (!value) return '未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatPluginBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '未知';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}
