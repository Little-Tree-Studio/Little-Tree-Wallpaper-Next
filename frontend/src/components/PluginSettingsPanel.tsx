import { useEffect, useMemo, useState } from 'react';
import {
  AlertDialog,
  Button,
  Card,
  Chip,
  SearchField,
  Spinner,
  Switch,
  toast,
} from '@heroui/react';
import { Bug, Copy, Download, Info, PackagePlus, RefreshCw, SearchX, ShieldAlert, Trash2 } from 'lucide-react';
import PluginDebugDialog from '@/components/PluginDebugDialog';
import { useNavigate } from '@/lib/router';
import {
  ELEVATED_PLUGIN_PERMISSIONS as elevatedPermissions,
  PLUGIN_PERMISSION_LABELS as permissionLabels,
  formatPluginBytes as formatBytes,
  formatPluginDateTime as formatDateTime,
  isPluginError,
  pluginStatusColor as statusColor,
  pluginStatusLabel as statusLabel,
} from '@/lib/pluginPresentation';
import {
  checkPluginUpdates,
  installPluginPackage,
  installStoreResource,
  listPlugins,
  PLUGIN_REGISTRY_CHANGED_EVENT,
  reloadPlugin,
  removePlugin,
  setPluginEnabled,
  updatePluginPackage,
} from '@/api/backend';
import type {
  Plugin,
  PluginContributionMap,
  PluginOperationResult,
  PluginUpdateInfo,
} from '@/types';

const contributionMeta: Array<{ kind: keyof PluginContributionMap; label: string }> = [
  { kind: 'announcements', label: '插件公告' },
  { kind: 'pages', label: '插件页面' },
  { kind: 'resource_pages', label: '资源页签' },
  { kind: 'navigation', label: '侧栏导航' },
  { kind: 'buttons', label: '界面按钮' },
  { kind: 'home_cards', label: '主页卡片' },
  { kind: 'overlays', label: '悬浮层' },
  { kind: 'widgets', label: '桌面小组件' },
  { kind: 'theme', label: '主题变量' },
  { kind: 'styles', label: '样式' },
];

type PluginFilter = 'all' | 'running' | 'disabled' | 'error';

const filterMeta: Array<{ id: PluginFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'running', label: '已启用' },
  { id: 'disabled', label: '已停用' },
  { id: 'error', label: '异常' },
];

function resultError(result: Plugin | PluginOperationResult): string | null {
  return result.error || (result.status === 'error' ? '插件操作失败' : null);
}

function errorMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

function contributionSummary(plugin: Plugin): Array<{ kind: keyof PluginContributionMap; label: string; count: number }> {
  const contributions = plugin.status === 'started'
    ? plugin.contributions
    : (plugin.manifest?.contributes ?? plugin.contributions);
  return contributionMeta
    .map(({ kind, label }) => ({ kind, label, count: contributions[kind]?.length ?? 0 }))
    .filter((item) => item.count > 0);
}

function buildDiagnostics(plugin: Plugin): string {
  const manifest = plugin.manifest;
  const metadata = manifest?.metadata;
  const privacy = metadata?.privacy;
  return [
    `Plugin: ${plugin.id}`,
    `Name: ${metadata?.name || '-'}`,
    `Version: ${manifest?.version || '-'}`,
    `Summary: ${metadata?.summary || '-'}`,
    `Author: ${metadata?.author?.name || '-'}`,
    `License: ${metadata?.license || '-'}`,
    `Metadata schema: v${manifest?.schema_version ?? '-'}`,
    `Privacy declared: ${privacy?.declared ? 'yes' : 'no'}`,
    `State: ${plugin.state}`,
    `Status: ${plugin.status}`,
    `Enabled: ${plugin.enabled ? 'yes' : 'no'}`,
    `Installed: ${plugin.installed_at || '-'}`,
    `Updated: ${plugin.updated_at || '-'}`,
    `Size: ${typeof plugin.installed_size_bytes === 'number' ? `${plugin.installed_size_bytes} bytes` : '-'}`,
    `Package SHA-256: ${plugin.package_hash || '-'}`,
    `Source: ${plugin.source || '-'}`,
    `Permissions: ${manifest?.permissions.join(', ') || '(none)'}`,
    `Actions: ${plugin.actions?.join(', ') || '(none)'}`,
    `Error: ${plugin.error || '-'}`,
  ].join('\n');
}

async function copyText(value: string, label: string): Promise<void> {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label}已复制`, { timeout: 2000 });
  } catch {
    toast.danger('复制失败', { description: '无法访问系统剪贴板', timeout: 3000 });
  }
}

function describeInstallResult(result: PluginOperationResult): string {
  const name = result.manifest?.metadata?.name || '插件';
  const version = result.manifest?.version;
  const previous = result.previous_version;
  const transition = previous && version && previous !== version
    ? `v${previous} → v${version}`
    : version ? `v${version}` : '';
  return [name, transition].filter(Boolean).join(' ');
}

function describeAddedPermissions(result: PluginOperationResult): string {
  const added = result.permission_changes?.added ?? [];
  return added.map((permission) => permissionLabels[permission] ?? permission).join('、');
}

interface PluginCardProps {
  plugin: Plugin;
  busy: boolean;
  pending: boolean;
  updateInfo?: PluginUpdateInfo;
  onToggle: (plugin: Plugin, enabled: boolean) => void;
  onReload: (plugin: Plugin) => void;
  onRemove: (plugin: Plugin) => void;
  onUpdate: (plugin: Plugin) => void;
  onStoreUpdate: (plugin: Plugin, update: PluginUpdateInfo) => void;
  onDebug: (plugin: Plugin) => void;
}

function PluginCard({
  plugin,
  busy,
  pending,
  updateInfo,
  onToggle,
  onReload,
  onRemove,
  onUpdate,
  onStoreUpdate,
  onDebug,
}: PluginCardProps) {
  const navigate = useNavigate();
  const manifest = plugin.manifest;
  const metadata = manifest?.metadata;
  const enabled = plugin.enabled;
  const contributions = contributionSummary(plugin);
  const actions = plugin.actions ?? [];
  const permissions = manifest?.permissions ?? [];
  const displayName = metadata?.name || plugin.id;

  return (
    <Card>
      <Card.Header className="flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Card.Title>{displayName}</Card.Title>
            <Chip size="sm" color={statusColor(plugin)} variant="soft">
              <Chip.Label>{statusLabel(plugin)}</Chip.Label>
            </Chip>
            {manifest?.version && (
              <Chip size="sm" variant="secondary"><Chip.Label>v{manifest.version}</Chip.Label></Chip>
            )}
            {updateInfo && (
              <Chip size="sm" color="warning" variant="soft">
                <Chip.Label>可更新至 v{updateInfo.version}</Chip.Label>
              </Chip>
            )}
            {pending && <Spinner size="sm" aria-label="正在处理插件操作" />}
          </div>
          <Card.Description className="mt-1 text-wrap-pretty">
            {metadata?.summary || metadata?.description || '插件清单不可用'}
          </Card.Description>
        </div>
        <Switch
          aria-label={`${enabled ? '停用' : '启用'} ${displayName}`}
          isSelected={enabled}
          isDisabled={busy}
          onChange={(selected) => onToggle(plugin, selected)}
        >
          <Switch.Content>
            <Switch.Control><Switch.Thumb /></Switch.Control>
            {enabled ? '已启用' : '已停用'}
          </Switch.Content>
        </Switch>
      </Card.Header>
      <Card.Content className="space-y-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">作者</dt>
            <dd>{metadata?.author?.name || '未知'}</dd>
          </div>
          <div>
            <dt className="text-muted">来源</dt>
            <dd className="break-all">{plugin.source || '已安装'}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted">插件 ID</dt>
            <dd className="flex items-center gap-1.5">
              <span className="min-w-0 break-all font-mono text-xs">{plugin.id}</span>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                className="shrink-0"
                aria-label={`复制 ${displayName} 的插件 ID`}
                onPress={() => void copyText(plugin.id, '插件 ID')}
              >
                <Copy size={13} />
              </Button>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted">包 SHA-256</dt>
            <dd className="flex items-center gap-1.5">
              {plugin.package_hash ? (
                <>
                  <span className="min-w-0 break-all font-mono text-xs">{plugin.package_hash}</span>
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    className="shrink-0"
                    aria-label={`复制 ${displayName} 的包哈希`}
                    onPress={() => void copyText(plugin.package_hash ?? '', '包哈希')}
                  >
                    <Copy size={13} />
                  </Button>
                </>
              ) : <span>不可用</span>}
            </dd>
          </div>
          <div>
            <dt className="text-muted">安装时间</dt>
            <dd>{formatDateTime(plugin.installed_at)}</dd>
          </div>
          <div>
            <dt className="text-muted">最近更新</dt>
            <dd>{formatDateTime(plugin.updated_at)}</dd>
          </div>
          <div>
            <dt className="text-muted">安装体积</dt>
            <dd>{formatBytes(plugin.installed_size_bytes)}</dd>
          </div>
          <div>
            <dt className="text-muted">已注册动作</dt>
            <dd>{actions.length ? `${actions.length} 个` : '无'}</dd>
          </div>
        </dl>

        <div>
          <h4 className="mb-2 text-sm font-medium">权限</h4>
          {permissions.length ? (
            <div className="flex flex-wrap gap-2">
              {permissions.map((permission) => (
                <Chip
                  key={permission}
                  size="sm"
                  color={elevatedPermissions[permission] ? 'warning' : 'default'}
                  variant={elevatedPermissions[permission] ? 'soft' : 'secondary'}
                >
                  <Chip.Label>{permissionLabels[permission] ?? permission}</Chip.Label>
                </Chip>
              ))}
            </div>
          ) : <p className="text-sm text-muted">无界面权限</p>}
          {permissions.some((permission) => elevatedPermissions[permission]) && (
            <p className="mt-2 flex items-start gap-2 text-xs text-warning">
              <ShieldAlert size={14} className="mt-0.5 shrink-0" />
              此插件可影响全局样式、主题或悬浮界面，请确认来源可信。
            </p>
          )}
        </div>

        {(contributions.length > 0 || actions.length > 0) && (
          <div>
            <h4 className="mb-2 text-sm font-medium">能力贡献</h4>
            {contributions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {contributions.map((item) => (
                  <Chip key={item.kind} size="sm" variant="secondary">
                    <Chip.Label>{item.label} ×{item.count}</Chip.Label>
                  </Chip>
                ))}
              </div>
            )}
            {actions.length > 0 && (
              <p className="mt-2 break-all text-xs text-muted">
                已注册动作：<span className="font-mono">{actions.join('、')}</span>
              </p>
            )}
          </div>
        )}

        {plugin.error && (
          <div className="rounded-xl bg-danger-soft p-3 text-sm text-danger" role="alert">
            {plugin.error}
          </div>
        )}
      </Card.Content>
      <Card.Footer className="flex flex-wrap items-center justify-end gap-2">
        {enabled && (
          <span className="w-full text-xs text-muted sm:mr-auto sm:w-auto">请先停用插件，再更新或移除。</span>
        )}
        <Button
          size="sm"
          variant="ghost"
          isDisabled={busy}
          onPress={() => navigate(`/plugin-info/${encodeURIComponent(plugin.id)}`)}
        >
          <Info size={14} />详情
        </Button>
        <Button
          size="sm"
          variant="ghost"
          isDisabled={busy}
          onPress={() => onDebug(plugin)}
        >
          <Bug size={14} />调试
        </Button>
        <Button
          size="sm"
          variant="ghost"
          isDisabled={busy}
          onPress={() => void copyText(buildDiagnostics(plugin), '诊断信息')}
        >
          <Copy size={14} />复制诊断
        </Button>
        <Button
          size="sm"
          variant="secondary"
          isDisabled={busy}
          onPress={() => onReload(plugin)}
        >
          <RefreshCw size={15} />重新加载
        </Button>
        <Button
          size="sm"
          variant="secondary"
          isDisabled={busy || enabled}
          onPress={() => onUpdate(plugin)}
        >
          <Download size={15} />本地更新
        </Button>
        {updateInfo && (
          <Button
            size="sm"
            variant="secondary"
            isDisabled={busy || enabled}
            onPress={() => onStoreUpdate(plugin, updateInfo)}
          >
            <Download size={15} />商店更新
          </Button>
        )}
        <Button
          size="sm"
          variant="danger"
          isDisabled={busy || enabled}
          onPress={() => onRemove(plugin)}
        >
          <Trash2 size={15} />移除
        </Button>
      </Card.Footer>
    </Card>
  );
}

export default function PluginSettingsPanel() {
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [enableTarget, setEnableTarget] = useState<Plugin | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Plugin | null>(null);
  const [updateTarget, setUpdateTarget] = useState<Plugin | null>(null);
  const [storeUpdateTarget, setStoreUpdateTarget] = useState<{ plugin: Plugin; update: PluginUpdateInfo } | null>(null);
  const [debugTarget, setDebugTarget] = useState<Plugin | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PluginFilter>('all');
  const [updates, setUpdates] = useState<Record<string, PluginUpdateInfo>>({});
  const [updatesCheckedAt, setUpdatesCheckedAt] = useState<string | null>(null);
  const [loadVersion, setLoadVersion] = useState(0);

  const busy = pending !== null || checkingUpdates;
  const refresh = () => setLoadVersion((version) => version + 1);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    listPlugins(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.error) throw new Error(result.error);
        setPlugins(result.plugins ?? []);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(reason, '插件列表加载失败'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadVersion]);

  useEffect(() => {
    const handleRegistryChange = () => refresh();
    window.addEventListener(PLUGIN_REGISTRY_CHANGED_EVENT, handleRegistryChange);
    return () => window.removeEventListener(PLUGIN_REGISTRY_CHANGED_EVENT, handleRegistryChange);
  }, []);

  const counts = useMemo<Record<PluginFilter, number>>(() => ({
    all: plugins.length,
    running: plugins.filter((plugin) => !isPluginError(plugin) && plugin.enabled).length,
    disabled: plugins.filter((plugin) => !isPluginError(plugin) && !plugin.enabled).length,
    error: plugins.filter(isPluginError).length,
  }), [plugins]);

  const filteredPlugins = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const sorted = [...plugins].sort((left, right) => {
      const rank = (plugin: Plugin) => (isPluginError(plugin) ? 0 : plugin.enabled ? 1 : 2);
      const rankDelta = rank(left) - rank(right);
      if (rankDelta !== 0) return rankDelta;
      const leftName = left.manifest?.metadata?.name || left.id;
      const rightName = right.manifest?.metadata?.name || right.id;
      return leftName.localeCompare(rightName, 'zh-CN') || left.id.localeCompare(right.id);
    });
    return sorted.filter((plugin) => {
      if (statusFilter === 'error' && !isPluginError(plugin)) return false;
      if (statusFilter === 'disabled' && (isPluginError(plugin) || plugin.enabled)) return false;
      if (statusFilter === 'running' && (isPluginError(plugin) || !plugin.enabled)) return false;
      if (!query) return true;
      const manifest = plugin.manifest;
      const metadata = manifest?.metadata;
      const searchable = [
        plugin.id,
        metadata?.name,
        metadata?.summary,
        metadata?.description,
        metadata?.author?.name,
        metadata?.license,
        ...(metadata?.tags ?? []),
        manifest?.version,
        plugin.error,
        ...(manifest?.permissions ?? []).map((permission) => permissionLabels[permission] ?? permission),
      ].filter(Boolean).join(' ').toLowerCase();
      return searchable.includes(query);
    });
  }, [plugins, searchQuery, statusFilter]);

  const updateCount = Object.keys(updates).length;

  const clearUpdatesFor = (pluginId: string) => {
    setUpdates((current) => {
      if (!(pluginId in current)) return current;
      const next = { ...current };
      delete next[pluginId];
      return next;
    });
  };

  const install = async () => {
    setInstallDialogOpen(false);
    setPending('install');
    try {
      const result = await installPluginPackage(undefined, false);
      if (result.state === 'cancelled' || result.status === 'cancelled') return;
      const failure = resultError(result);
      if (failure) throw new Error(failure);
      toast.success('插件已安装', {
        description: describeInstallResult(result),
        timeout: 3500,
      });
      refresh();
    } catch (reason) {
      toast.danger('插件安装失败', {
        description: errorMessage(reason, '无法安装插件包'),
        timeout: 0,
      });
    } finally {
      setPending(null);
    }
  };

  const toggle = async (plugin: Plugin, enabled: boolean) => {
    setPending(plugin.id);
    try {
      const result = await setPluginEnabled(plugin.id, enabled);
      const failure = resultError(result);
      if (failure) throw new Error(failure);
      toast.success(enabled ? '插件已启用' : '插件已停用', {
        description: plugin.manifest?.metadata?.name || plugin.id,
        timeout: 3000,
      });
      refresh();
    } catch (reason) {
      toast.danger(enabled ? '启用失败' : '停用失败', {
        description: errorMessage(reason, '插件状态更新失败'),
        timeout: 0,
      });
    } finally {
      setPending(null);
    }
  };

  const requestToggle = (plugin: Plugin, enabled: boolean) => {
    if (enabled) {
      setEnableTarget(plugin);
      return;
    }
    void toggle(plugin, false);
  };

  const reload = async (plugin: Plugin) => {
    setPending(plugin.id);
    try {
      const result = await reloadPlugin(plugin.id);
      const failure = resultError(result);
      if (failure) throw new Error(failure);
      toast.success('插件已重新加载', { description: plugin.manifest?.metadata?.name || plugin.id, timeout: 3000 });
      refresh();
    } catch (reason) {
      toast.danger('重新加载失败', {
        description: errorMessage(reason, '插件重新加载失败'),
        timeout: 0,
      });
    } finally {
      setPending(null);
    }
  };

  const confirmRemove = async () => {
    const plugin = removeTarget;
    if (!plugin) return;
    setRemoveTarget(null);
    setPending(plugin.id);
    try {
      const result = await removePlugin(plugin.id);
      const failure = resultError(result);
      if (failure) throw new Error(failure);
      clearUpdatesFor(plugin.id);
      toast.success('插件已移除', { description: plugin.manifest?.metadata?.name || plugin.id, timeout: 3000 });
      refresh();
    } catch (reason) {
      toast.danger('移除失败', {
        description: errorMessage(reason, '请先停用插件后再移除'),
        timeout: 0,
      });
    } finally {
      setPending(null);
    }
  };

  const confirmUpdate = async () => {
    const plugin = updateTarget;
    if (!plugin) return;
    setUpdateTarget(null);
    setPending(plugin.id);
    try {
      const result = await updatePluginPackage(plugin.id, undefined, false);
      if (result.state === 'cancelled' || result.status === 'cancelled') return;
      const failure = resultError(result);
      if (failure) throw new Error(failure);
      clearUpdatesFor(plugin.id);
      const addedPermissions = describeAddedPermissions(result);
      const title = result.change === 'downgraded'
        ? '插件已降级安装'
        : result.change === 'reinstalled'
          ? '插件已重新安装'
          : '插件已更新';
      toast.success(title, {
        description: `${describeInstallResult(result)}${addedPermissions ? `；新增权限：${addedPermissions}` : ''}`,
        timeout: 4500,
      });
      refresh();
    } catch (reason) {
      toast.danger('插件更新失败', {
        description: errorMessage(reason, '无法更新插件包'),
        timeout: 0,
      });
    } finally {
      setPending(null);
    }
  };

  const confirmStoreUpdate = async () => {
    const target = storeUpdateTarget;
    if (!target) return;
    setStoreUpdateTarget(null);
    setPending(target.plugin.id);
    try {
      const response = await installStoreResource(target.update.resource);
      const result = response.result as PluginOperationResult | undefined;
      if (result) {
        const failure = resultError(result);
        if (failure) throw new Error(failure);
      }
      clearUpdatesFor(target.plugin.id);
      toast.success('插件已从商店更新', {
        description: `${target.update.name}：v${target.update.current_version} → v${target.update.version}`,
        timeout: 4500,
      });
      refresh();
    } catch (reason) {
      toast.danger('商店更新失败', {
        description: errorMessage(reason, '请先在商店确认插件兼容性后重试'),
        timeout: 0,
      });
    } finally {
      setPending(null);
    }
  };

  const checkUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const result = await checkPluginUpdates();
      if (result.error) throw new Error(result.error);
      const next: Record<string, PluginUpdateInfo> = {};
      for (const update of result.updates ?? []) {
        next[update.plugin_id] = update;
      }
      setUpdates(next);
      setUpdatesCheckedAt(result.checked_at || null);
      if (Object.keys(next).length === 0) {
        toast.success('未发现可用更新', {
          description: '仅匹配资源商店中已发布的同 ID 插件',
          timeout: 3000,
        });
      } else {
        toast.success(`发现 ${Object.keys(next).length} 个可用更新`, { timeout: 3000 });
      }
    } catch (reason) {
      toast.danger('检查更新失败', {
        description: errorMessage(reason, '无法读取资源商店插件列表'),
        timeout: 0,
      });
    } finally {
      setCheckingUpdates(false);
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
  };

  return (
    <div className="space-y-4">
      <Card>
        <Card.Header className="flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <Card.Title>插件管理</Card.Title>
            <Card.Description>
              安装、启用和更新受信任的声明式插件。插件代码在本机运行，请仅使用来源可信、经过审查的软件包。
            </Card.Description>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              isIconOnly
              aria-label="刷新插件列表"
              isDisabled={busy}
              onPress={refresh}
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </Button>
            <Button
              size="sm"
              variant="secondary"
              isPending={checkingUpdates}
              isDisabled={plugins.length === 0 || pending !== null}
              onPress={() => void checkUpdates()}
            >
              {({ isPending }) => (
                <>
                  {isPending ? <Spinner color="current" size="sm" /> : <Download size={15} />}
                  检查更新
                </>
              )}
            </Button>
            <Button
              size="sm"
              isPending={pending === 'install'}
              isDisabled={checkingUpdates || (pending !== null && pending !== 'install')}
              onPress={() => setInstallDialogOpen(true)}
            >
              {({ isPending }) => (
                <>
                  {isPending ? <Spinner color="current" size="sm" /> : <PackagePlus size={16} />}
                  安装插件
                </>
              )}
            </Button>
          </div>
        </Card.Header>
        <Card.Content className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Chip size="sm" variant="secondary"><Chip.Label>共 {counts.all} 个</Chip.Label></Chip>
            <Chip size="sm" color="success" variant="soft"><Chip.Label>已启用 {counts.running}</Chip.Label></Chip>
            <Chip size="sm" variant="secondary"><Chip.Label>已停用 {counts.disabled}</Chip.Label></Chip>
            <Chip size="sm" color={counts.error > 0 ? 'danger' : 'default'} variant="soft">
              <Chip.Label>异常 {counts.error}</Chip.Label>
            </Chip>
            {updateCount > 0 && (
              <Chip size="sm" color="warning" variant="soft"><Chip.Label>可用更新 {updateCount}</Chip.Label></Chip>
            )}
            {updatesCheckedAt && (
              <span className="text-xs text-muted">上次检查：{formatDateTime(updatesCheckedAt)}</span>
            )}
          </div>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <SearchField
              aria-label="搜索插件"
              variant="secondary"
              className="w-full lg:max-w-sm"
              value={searchQuery}
              onChange={(value) => setSearchQuery(String(value))}
            >
              <SearchField.Group>
                <SearchField.SearchIcon />
                <SearchField.Input placeholder="搜索名称、ID、作者或权限..." />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="按状态筛选插件">
              {filterMeta.map((item) => {
                const active = statusFilter === item.id;
                return (
                  <Button
                    key={item.id}
                    size="sm"
                    variant={active ? 'primary' : 'secondary'}
                    aria-label={`${item.label}筛选${active ? '（当前）' : ''}`}
                    onPress={() => setStatusFilter(item.id)}
                  >
                    {item.label} {counts[item.id]}
                  </Button>
                );
              })}
            </div>
          </div>
        </Card.Content>
      </Card>

      {loading && plugins.length === 0 && (
        <Card className="flex items-center justify-center gap-3 py-16">
          <Spinner size="sm" />
          <p className="text-sm text-muted">正在加载插件...</p>
        </Card>
      )}

      {error && (
        <Card className="items-start">
          <Card.Header>
            <Card.Title className="text-danger">插件列表加载失败</Card.Title>
            <Card.Description>{error}</Card.Description>
          </Card.Header>
          <Card.Footer><Button size="sm" variant="secondary" onPress={refresh}>重试</Button></Card.Footer>
        </Card>
      )}

      {!loading && !error && plugins.length === 0 && (
        <Card className="py-10 text-center">
          <Card.Header className="items-center gap-2">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-secondary text-muted">
              <PackagePlus size={22} />
            </div>
            <Card.Title>尚未安装插件</Card.Title>
            <Card.Description>
              安装 .ltp 插件包后，可在这里启用、更新并查看权限与能力贡献。
            </Card.Description>
          </Card.Header>
          <Card.Footer className="justify-center">
            <Button size="sm" variant="secondary" onPress={() => setInstallDialogOpen(true)}>
              <PackagePlus size={15} />安装第一个插件
            </Button>
          </Card.Footer>
        </Card>
      )}

      {plugins.length > 0 && !error && filteredPlugins.length === 0 && (
        <Card className="py-10 text-center">
          <Card.Header className="items-center gap-2">
            <SearchX size={24} className="text-muted" />
            <Card.Title>没有匹配的插件</Card.Title>
            <Card.Description>尝试修改搜索关键词或切换状态筛选。</Card.Description>
          </Card.Header>
          <Card.Footer className="justify-center">
            <Button size="sm" variant="secondary" onPress={clearFilters}>清除筛选</Button>
          </Card.Footer>
        </Card>
      )}

      {filteredPlugins.map((plugin) => (
        <PluginCard
          key={plugin.id}
          plugin={plugin}
          busy={busy}
          pending={pending === plugin.id}
          updateInfo={updates[plugin.id]}
          onToggle={requestToggle}
          onReload={(item) => void reload(item)}
          onRemove={setRemoveTarget}
          onUpdate={setUpdateTarget}
          onStoreUpdate={(item, update) => setStoreUpdateTarget({ plugin: item, update })}
          onDebug={setDebugTarget}
        />
      ))}

      <PluginDebugDialog plugin={debugTarget} onClose={() => setDebugTarget(null)} />

      <AlertDialog.Backdrop isOpen={installDialogOpen} onOpenChange={setInstallDialogOpen}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning"><ShieldAlert size={20} /></AlertDialog.Icon>
              <AlertDialog.Heading>安装受信任的插件？</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-sm text-muted">
                插件包含会在本机运行的 Python 代码。声明式界面会限制前端能力，
                但无法替代对插件来源和代码的信任审查。确认后将打开文件选择器，安装完成后插件默认保持停用。
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="ghost" onPress={() => setInstallDialogOpen(false)}>取消</Button>
              <Button variant="danger" onPress={() => void install()}>我信任此插件，选择文件</Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>

      <AlertDialog.Backdrop isOpen={enableTarget !== null} onOpenChange={(open) => !open && setEnableTarget(null)}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning"><ShieldAlert size={20} /></AlertDialog.Icon>
              <AlertDialog.Heading>运行此插件？</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <div className="space-y-3 text-sm text-muted">
                <p>
                  “{enableTarget?.manifest?.metadata?.name || enableTarget?.id}”的 Python 代码将以应用当前权限在本机运行。
                  界面权限清单不是 Python 沙箱，请仅启用已审查且来源可信的插件。
                </p>
                {enableTarget?.manifest?.permissions.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {enableTarget.manifest.permissions.map((permission) => (
                      <Chip key={permission} size="sm" variant="secondary">
                        <Chip.Label>{permissionLabels[permission] ?? permission}</Chip.Label>
                      </Chip>
                    ))}
                  </div>
                ) : null}
                {enableTarget?.package_hash && (
                  <p className="break-all font-mono text-xs">SHA-256: {enableTarget.package_hash}</p>
                )}
              </div>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="ghost" onPress={() => setEnableTarget(null)}>取消</Button>
              <Button
                variant="danger"
                onPress={() => {
                  const plugin = enableTarget;
                  setEnableTarget(null);
                  if (plugin) void toggle(plugin, true);
                }}
              >
                我信任并运行此插件
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>

      <AlertDialog.Backdrop isOpen={updateTarget !== null} onOpenChange={(open) => !open && setUpdateTarget(null)}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning"><ShieldAlert size={20} /></AlertDialog.Icon>
              <AlertDialog.Heading>更新插件？</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <div className="space-y-3 text-sm text-muted">
                <p>
                  将打开文件选择器，为“{updateTarget?.manifest?.metadata?.name || updateTarget?.id}”选择同一插件 ID 的新版 .ltp 软件包。
                </p>
                <p>
                  更新会替换程序文件并保留插件数据、设置与缓存。若选择其他插件 ID 或旧版本，操作会被拒绝。
                </p>
              </div>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="ghost" onPress={() => setUpdateTarget(null)}>取消</Button>
              <Button variant="danger" onPress={() => void confirmUpdate()}>选择插件包并更新</Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>

      <AlertDialog.Backdrop
        isOpen={storeUpdateTarget !== null}
        onOpenChange={(open) => !open && setStoreUpdateTarget(null)}
      >
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning"><ShieldAlert size={20} /></AlertDialog.Icon>
              <AlertDialog.Heading>从商店更新插件？</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <div className="space-y-3 text-sm text-muted">
                <p>
                  “{storeUpdateTarget?.update.name || storeUpdateTarget?.plugin.manifest?.metadata?.name}”：
                  v{storeUpdateTarget?.update.current_version} → v{storeUpdateTarget?.update.version}。
                </p>
                <p>
                  更新将下载并替换程序文件，保留插件数据、设置与缓存。请确认商店来源与作者可信；
                  更新完成后插件保持停用，需要再次确认后才会运行。
                </p>
              </div>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="ghost" onPress={() => setStoreUpdateTarget(null)}>取消</Button>
              <Button variant="danger" onPress={() => void confirmStoreUpdate()}>我信任并更新</Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>

      <AlertDialog.Backdrop isOpen={removeTarget !== null} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger"><Trash2 size={20} /></AlertDialog.Icon>
              <AlertDialog.Heading>移除插件？</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-sm text-muted">
                将移除“{removeTarget?.manifest?.metadata?.name || removeTarget?.id}”及其插件数据、设置和缓存。
                此操作不可撤销，且插件必须处于停用状态。
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="ghost" onPress={() => setRemoveTarget(null)}>取消</Button>
              <Button variant="danger" onPress={() => void confirmRemove()}>确认移除</Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}
