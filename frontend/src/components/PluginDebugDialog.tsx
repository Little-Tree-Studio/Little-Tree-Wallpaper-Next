import { useEffect, useState } from 'react';
import {
  Button,
  Chip,
  Modal,
  ScrollShadow,
  Spinner,
  Tabs,
  TextArea,
  toast,
} from '@heroui/react';
import { Bug, Copy, Play, RefreshCw, Trash2 } from 'lucide-react';
import {
  clearPluginLogs,
  getPluginDebugSnapshot,
  getPluginLogs,
  invokePluginAction,
} from '@/api/backend';
import {
  ELEVATED_PLUGIN_PERMISSIONS,
  PLUGIN_PERMISSION_LABELS,
  formatPluginBytes,
  formatPluginDateTime,
  pluginStatusColor,
  pluginStatusLabel,
} from '@/lib/pluginPresentation';
import type {
  Plugin,
  PluginDebugSnapshot,
  PluginErrorReport,
  PluginLogEntry,
  PluginOperationResult,
  PluginStorageStats,
} from '@/types';

type DebugTab = 'overview' | 'logs' | 'settings' | 'actions';

interface PluginDebugDialogProps {
  plugin: Plugin | null;
  onClose: () => void;
}

function logLevelColor(level: string): 'default' | 'success' | 'warning' | 'danger' {
  if (level === 'ERROR' || level === 'CRITICAL') return 'danger';
  if (level === 'WARNING') return 'warning';
  if (level === 'INFO') return 'success';
  return 'default';
}

function parsePayload(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'JSON 解析失败' };
  }
}

function formatActionResult(result: unknown): string {
  if (result === undefined) return 'null';
  try {
    const serialized = JSON.stringify(result, null, 2);
    if (serialized === undefined) return String(result);
    return serialized.length > 20000 ? `${serialized.slice(0, 20000)}\n…[truncated]` : serialized;
  } catch {
    return String(result);
  }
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

function formatErrorReport(report: PluginErrorReport): string {
  const context = Object.entries(report.context);
  return [
    `[${report.timestamp}] [${report.phase}] ${report.message}`,
    report.exception_type ? `Exception: ${report.exception_type}` : '',
    context.length ? `Context: ${context.map(([key, value]) => `${key}=${value}`).join(', ')}` : '',
    report.traceback,
  ].filter(Boolean).join('\n');
}

function StorageTile({ label, stats }: { label: string; stats?: Partial<PluginStorageStats> }) {
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{formatPluginBytes(stats?.bytes ?? 0)}</p>
      <p className="text-xs text-muted">
        {stats?.files ?? 0} 个文件{stats?.truncated ? ' · 统计已截断' : ''}
      </p>
    </div>
  );
}

function ErrorReportCard({ report }: { report: PluginErrorReport }) {
  const context = Object.entries(report.context)
    .map(([key, value]) => `${key}=${value}`)
    .join(' · ');
  const subtitle = [report.phase, report.exception_type, context].filter(Boolean).join(' · ');
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{report.message || report.exception_type || '插件异常'}</p>
          <p className="mt-0.5 break-words text-xs text-muted">
            {formatPluginDateTime(report.timestamp)}{subtitle ? ` · ${subtitle}` : ''}
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          isDisabled={!report.traceback && !report.message}
          onPress={() => void copyText(formatErrorReport(report), '异常报告')}
        >
          <Copy size={13} />复制报告
        </Button>
      </div>
      {report.traceback && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted">查看堆栈</summary>
          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-secondary p-2 font-mono text-xs text-muted">
            {report.traceback}
          </pre>
        </details>
      )}
    </div>
  );
}

export default function PluginDebugDialog({ plugin, onClose }: PluginDebugDialogProps) {
  const [snapshot, setSnapshot] = useState<PluginDebugSnapshot | null>(null);
  const [logs, setLogs] = useState<PluginLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<DebugTab>('overview');
  const [selectedAction, setSelectedAction] = useState<string | null>(null);
  const [payloadText, setPayloadText] = useState('{}');
  const [actionPending, setActionPending] = useState(false);
  const [actionOutput, setActionOutput] = useState<{ ok: boolean; label: string; text: string } | null>(null);

  const pluginId = plugin?.id ?? null;
  const displayPlugin = snapshot?.plugin ?? plugin;

  useEffect(() => {
    if (!pluginId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setSnapshot(null);
    setLogs([]);
    setTab('overview');
    setSelectedAction(null);
    setPayloadText('{}');
    setActionOutput(null);
    Promise.all([
      getPluginDebugSnapshot(pluginId, controller.signal),
      getPluginLogs(pluginId, 150, null, controller.signal),
    ])
      .then(([snapshotResult, logsResult]) => {
        if (controller.signal.aborted) return;
        if (snapshotResult.error) throw new Error(snapshotResult.error);
        if (logsResult.error) throw new Error(logsResult.error);
        setSnapshot(snapshotResult);
        setLogs(logsResult.logs ?? []);
        setSelectedAction(snapshotResult.plugin?.actions?.[0] ?? null);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : '无法读取插件诊断信息');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [pluginId]);

  const refreshDiagnostics = async () => {
    if (!pluginId) return;
    setRefreshing(true);
    try {
      const [snapshotResult, logsResult] = await Promise.all([
        getPluginDebugSnapshot(pluginId),
        getPluginLogs(pluginId, 150),
      ]);
      if (snapshotResult.error) throw new Error(snapshotResult.error);
      if (logsResult.error) throw new Error(logsResult.error);
      setSnapshot(snapshotResult);
      setLogs(logsResult.logs ?? []);
      setSelectedAction((current) => {
        if (current && snapshotResult.plugin?.actions?.includes(current)) return current;
        return snapshotResult.plugin?.actions?.[0] ?? null;
      });
      setError(null);
    } catch (reason) {
      toast.danger('刷新诊断失败', {
        description: reason instanceof Error ? reason.message : '无法读取插件诊断信息',
        timeout: 3000,
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleClearLogs = async () => {
    if (!pluginId) return;
    setClearingLogs(true);
    try {
      const result = await clearPluginLogs(pluginId);
      if (result.error) throw new Error(result.error);
      setLogs([]);
      setSnapshot((current) => (current ? { ...current, log_count: 0 } : current));
      toast.success('插件日志已清除', { timeout: 2000 });
    } catch (reason) {
      toast.danger('清除日志失败', {
        description: reason instanceof Error ? reason.message : '无法清除插件日志',
        timeout: 3000,
      });
    } finally {
      setClearingLogs(false);
    }
  };

  const runAction = async () => {
    if (!pluginId || !selectedAction) return;
    const parsed = parsePayload(payloadText);
    if (!parsed.ok) {
      setActionOutput({ ok: false, label: '参数无效', text: `JSON 解析失败：${parsed.error}` });
      return;
    }
    setActionPending(true);
    setActionOutput(null);
    try {
      const result: PluginOperationResult = await invokePluginAction(pluginId, selectedAction, parsed.value);
      if (result.error || result.status === 'error') {
        setActionOutput({ ok: false, label: '调用失败', text: result.error || '插件动作执行失败' });
      } else {
        setActionOutput({ ok: true, label: '返回结果', text: formatActionResult(result.result) });
      }
      await refreshDiagnostics();
    } catch (reason) {
      setActionOutput({
        ok: false,
        label: '调用失败',
        text: reason instanceof Error ? reason.message : '插件动作调用失败',
      });
    } finally {
      setActionPending(false);
    }
  };

  const manifest = displayPlugin?.manifest;
  const permissions = manifest?.permissions ?? [];
  const actions = displayPlugin?.actions ?? [];

  return (
    <Modal.Backdrop isOpen={plugin !== null} onOpenChange={(open) => !open && onClose()}>
      <Modal.Container size="lg">
        <Modal.Dialog>
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-default text-foreground">
              <Bug className="size-5" />
            </Modal.Icon>
            <div className="min-w-0">
              <Modal.Heading>插件调试 · {displayPlugin?.manifest?.metadata?.name || displayPlugin?.id || plugin?.id}</Modal.Heading>
              <p className="mt-1 break-all text-xs text-muted">
                {displayPlugin?.id || plugin?.id}
                {manifest?.version ? ` · v${manifest.version}` : ''}
              </p>
            </div>
          </Modal.Header>
          <Modal.Body>
            {loading && !snapshot && (
              <div className="flex items-center justify-center gap-3 py-16">
                <Spinner size="sm" />
                <span className="text-sm text-muted">正在读取插件诊断信息...</span>
              </div>
            )}

            {error && !snapshot && (
              <div className="space-y-3 py-8 text-center">
                <p className="text-sm text-danger">{error}</p>
                <Button size="sm" variant="secondary" onPress={() => void refreshDiagnostics()}>
                  <RefreshCw size={15} />重试
                </Button>
              </div>
            )}

            {snapshot && displayPlugin && (
              <Tabs
                selectedKey={tab}
                onSelectionChange={(key) => setTab(String(key) as DebugTab)}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="插件调试面板">
                    <Tabs.Tab id="overview">概览<Tabs.Indicator /></Tabs.Tab>
                    <Tabs.Tab id="logs">日志 {logs.length}<Tabs.Indicator /></Tabs.Tab>
                    <Tabs.Tab id="settings">配置与数据<Tabs.Indicator /></Tabs.Tab>
                    <Tabs.Tab id="actions">动作调试<Tabs.Indicator /></Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>

                <Tabs.Panel id="overview" className="pt-4">
                  <ScrollShadow className="max-h-[55vh]">
                    <div className="space-y-4 pr-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Chip size="sm" color={pluginStatusColor(displayPlugin)} variant="soft">
                          <Chip.Label>{pluginStatusLabel(displayPlugin)}</Chip.Label>
                        </Chip>
                        {manifest?.version && (
                          <Chip size="sm" variant="secondary"><Chip.Label>v{manifest.version}</Chip.Label></Chip>
                        )}
                        {displayPlugin.last_error_at && (
                          <Chip size="sm" color="warning" variant="soft">
                            <Chip.Label>最近异常 {formatPluginDateTime(displayPlugin.last_error_at)}</Chip.Label>
                          </Chip>
                        )}
                      </div>

                      {displayPlugin.error && (
                        <div className="rounded-xl bg-danger-soft p-3 text-sm text-danger" role="alert">
                          {displayPlugin.error}
                        </div>
                      )}

                      <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <div>
                          <dt className="text-muted">作者</dt>
                          <dd>{manifest?.metadata?.author?.name || '未知'}</dd>
                        </div>
                        <div>
                          <dt className="text-muted">来源</dt>
                          <dd className="break-all">{displayPlugin.source || '已安装'}</dd>
                        </div>
                        <div>
                          <dt className="text-muted">安装时间</dt>
                          <dd>{formatPluginDateTime(displayPlugin.installed_at)}</dd>
                        </div>
                        <div>
                          <dt className="text-muted">最近更新</dt>
                          <dd>{formatPluginDateTime(displayPlugin.updated_at)}</dd>
                        </div>
                        <div>
                          <dt className="text-muted">安装体积</dt>
                          <dd>{formatPluginBytes(displayPlugin.installed_size_bytes)}</dd>
                        </div>
                        <div>
                          <dt className="text-muted">最近异常</dt>
                          <dd>{formatPluginDateTime(displayPlugin.last_error_at)}</dd>
                        </div>
                        <div className="sm:col-span-2">
                          <dt className="text-muted">包 SHA-256</dt>
                          <dd className="flex items-center gap-1.5">
                            <span className="min-w-0 break-all font-mono text-xs">{displayPlugin.package_hash || '不可用'}</span>
                            {displayPlugin.package_hash && (
                              <Button
                                isIconOnly
                                size="sm"
                                variant="ghost"
                                className="shrink-0"
                                aria-label="复制包哈希"
                                onPress={() => void copyText(displayPlugin.package_hash ?? '', '包哈希')}
                              >
                                <Copy size={13} />
                              </Button>
                            )}
                          </dd>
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
                                color={ELEVATED_PLUGIN_PERMISSIONS[permission] ? 'warning' : 'default'}
                                variant={ELEVATED_PLUGIN_PERMISSIONS[permission] ? 'soft' : 'secondary'}
                              >
                                <Chip.Label>{PLUGIN_PERMISSION_LABELS[permission] ?? permission}</Chip.Label>
                              </Chip>
                            ))}
                          </div>
                        ) : <p className="text-sm text-muted">无界面权限</p>}
                      </div>

                      <div>
                        <h4 className="mb-2 text-sm font-medium">
                          异常报告 {snapshot.error_reports.length ? `(${snapshot.error_reports.length})` : ''}
                        </h4>
                        {snapshot.error_reports.length ? (
                          <div className="space-y-2">
                            {snapshot.error_reports.map((report, index) => (
                              <ErrorReportCard key={`${report.timestamp}-${index}`} report={report} />
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-muted">暂无异常报告</p>
                        )}
                      </div>
                    </div>
                  </ScrollShadow>
                </Tabs.Panel>

                <Tabs.Panel id="logs" className="pt-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted">最多保留 {snapshot.log_count} 条内存日志，显示最近 150 条</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        isDisabled={refreshing}
                        onPress={() => void refreshDiagnostics()}
                      >
                        <RefreshCw size={14} />刷新日志
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        isDisabled={clearingLogs || logs.length === 0}
                        onPress={() => void handleClearLogs()}
                      >
                        <Trash2 size={14} />清除日志
                      </Button>
                    </div>
                  </div>
                  <ScrollShadow className="max-h-[55vh]">
                    {logs.length === 0 ? (
                      <div className="rounded-xl border border-border p-8 text-center text-sm text-muted">
                        暂无日志。插件可通过 context.logger 写入日志，启动、停止与异常也会记录在这里。
                      </div>
                    ) : (
                      <div className="space-y-2 pr-1">
                        {logs.map((entry, index) => (
                          <div key={`${entry.timestamp}-${index}`} className="rounded-lg bg-surface-secondary px-3 py-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <Chip size="sm" color={logLevelColor(entry.level)} variant="soft">
                                <Chip.Label>{entry.level}</Chip.Label>
                              </Chip>
                              <span className="font-mono text-muted">{formatPluginDateTime(entry.timestamp)}</span>
                            </div>
                            <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-xs">{entry.message}</pre>
                          </div>
                        ))}
                      </div>
                    )}
                  </ScrollShadow>
                </Tabs.Panel>

                <Tabs.Panel id="settings" className="pt-4">
                  <ScrollShadow className="max-h-[55vh]">
                    <div className="space-y-4 pr-1">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <StorageTile label="插件数据" stats={snapshot.storage.data} />
                        <StorageTile label="插件配置" stats={snapshot.storage.config} />
                        <StorageTile label="插件缓存" stats={snapshot.storage.cache} />
                      </div>

                      <div>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-sm font-medium">插件设置</h4>
                          <Button
                            size="sm"
                            variant="ghost"
                            isDisabled={snapshot.settings === null}
                            onPress={() => void copyText(JSON.stringify(snapshot.settings ?? {}, null, 2), '插件设置')}
                          >
                            <Copy size={13} />复制 JSON
                          </Button>
                        </div>
                        {snapshot.settings_error ? (
                          <div className="rounded-xl bg-danger-soft p-3 text-sm text-danger" role="alert">
                            {snapshot.settings_error}
                          </div>
                        ) : (
                          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-surface-secondary p-3 font-mono text-xs">
                            {JSON.stringify(snapshot.settings ?? {}, null, 2)}
                          </pre>
                        )}
                        <p className="mt-2 text-xs text-muted">
                          设置来自插件配置目录的 settings.json，由 PluginContext 设置 API 维护；数据与缓存目录随插件启用和运行写入。
                        </p>
                      </div>
                    </div>
                  </ScrollShadow>
                </Tabs.Panel>

                <Tabs.Panel id="actions" className="pt-4">
                  <ScrollShadow className="max-h-[55vh]">
                    <div className="space-y-4 pr-1">
                      <p className="text-sm text-muted">
                        选择插件已注册的动作并发送 JSON 参数，返回值与异常会记录到日志和异常报告中，便于开发调试与询问插件状态。
                      </p>
                      {actions.length ? (
                        <>
                          <div className="flex flex-wrap gap-2">
                            {actions.map((action) => (
                              <Button
                                key={action}
                                size="sm"
                                variant={selectedAction === action ? 'primary' : 'secondary'}
                                aria-label={`选择动作 ${action}`}
                                onPress={() => {
                                  setSelectedAction(action);
                                  setActionOutput(null);
                                }}
                              >
                                {action}
                              </Button>
                            ))}
                          </div>
                          <div className="space-y-2">
                            <p className="text-sm font-medium">参数 JSON</p>
                            <TextArea
                              aria-label="动作参数 JSON"
                              variant="secondary"
                              rows={5}
                              className="font-mono text-xs"
                              placeholder='{"step": 1}'
                              value={payloadText}
                              onChange={(event) => setPayloadText(event.target.value)}
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              isPending={actionPending}
                              isDisabled={!selectedAction || actionPending}
                              onPress={() => void runAction()}
                            >
                              {({ isPending }) => (
                                <>
                                  {isPending ? <Spinner color="current" size="sm" /> : <Play size={15} />}
                                  调用动作
                                </>
                              )}
                            </Button>
                            <span className="text-xs text-muted">当前动作：{selectedAction || '未选择'}</span>
                          </div>
                          {actionOutput && (
                            <div
                              className={`rounded-xl p-3 ${actionOutput.ok ? 'bg-surface-secondary' : 'bg-danger-soft text-danger'}`}
                              role={actionOutput.ok ? 'status' : 'alert'}
                            >
                              <p className="text-xs font-medium">{actionOutput.label}</p>
                              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">
                                {actionOutput.text}
                              </pre>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="rounded-xl border border-border p-8 text-center text-sm text-muted">
                          当前插件未注册可用动作。启用插件并在 setup/on_start 中通过 context.register_action 注册后，可在这里调试调用。
                        </div>
                      )}
                    </div>
                  </ScrollShadow>
                </Tabs.Panel>
              </Tabs>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={loading || refreshing || actionPending}
              onPress={() => void refreshDiagnostics()}
            >
              <RefreshCw size={14} />刷新诊断
            </Button>
            <Button size="sm" variant="secondary" slot="close">关闭</Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
