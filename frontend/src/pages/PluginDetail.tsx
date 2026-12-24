import { useEffect, useState } from 'react';
import { useParams } from 'wouter';
import { Alert, Button, Card, Chip, Skeleton, toast } from '@heroui/react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft, BookOpen, Bug, Copy, ExternalLink, FileText, Globe2,
  Link2, Mail, Puzzle, RefreshCw, ShieldAlert, ShieldCheck, UserRound,
} from 'lucide-react';
import PluginDebugDialog from '@/components/PluginDebugDialog';
import ImageWithFallback from '@/components/ImageWithFallback';
import {
  listPlugins,
  openUrl,
  PLUGIN_REGISTRY_CHANGED_EVENT,
  pluginAssetUrl,
} from '@/api/backend';
import { useNavigate } from '@/lib/router';
import {
  ELEVATED_PLUGIN_PERMISSIONS,
  PLUGIN_PERMISSION_LABELS,
  formatPluginBytes,
  formatPluginDateTime,
  isPluginError,
  pluginStatusColor,
  pluginStatusLabel,
} from '@/lib/pluginPresentation';
import type {
  Plugin,
  PluginContributionMap,
  PluginLocalDataLocation,
  PluginPrivacyDeclaration,
} from '@/types';

const PRIVACY_FLAGS = [
  { key: 'collects_personal_data', label: '收集个人数据', trueColor: 'danger' as const },
  { key: 'collects_usage_data', label: '收集使用统计', trueColor: 'warning' as const },
  { key: 'shares_data_with_third_parties', label: '与第三方共享数据', trueColor: 'danger' as const },
  { key: 'network_access', label: '访问网络', trueColor: 'warning' as const },
] as const;

const LOCAL_DATA_LOCATION_LABELS: Record<PluginLocalDataLocation, string> = {
  settings: '插件设置',
  plugin_data: '插件数据目录',
  cache: '缓存目录',
  install_directory: '安装目录',
  other: '其他本地位置',
};

const CONTRIBUTION_LABELS: Array<{ kind: keyof PluginContributionMap; label: string }> = [
  { kind: 'announcements', label: '插件公告' },
  { kind: 'pages', label: '页面' },
  { kind: 'resource_pages', label: '资源页签' },
  { kind: 'navigation', label: '侧栏导航' },
  { kind: 'buttons', label: '全局按钮' },
  { kind: 'home_cards', label: '主页卡片' },
  { kind: 'overlays', label: '悬浮层' },
  { kind: 'widgets', label: '桌面小组件' },
  { kind: 'theme', label: '主题变量' },
  { kind: 'styles', label: '样式' },
];

function decodePluginId(value: string | undefined): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function openExternalUrl(url?: string | null): void {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) void openUrl(url);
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

function MarkdownContent({ text }: { text: string }) {
  return (
    <div className="prose prose-sm max-w-none text-sm leading-6 text-foreground">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              className="inline-flex items-center gap-1 text-primary underline underline-offset-2"
              onClick={(event) => {
                event.preventDefault();
                openExternalUrl(href);
              }}
            >
              {children}
              <ExternalLink size={12} />
            </a>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

function PrivacyDeclarationCard({ privacy }: { privacy: PluginPrivacyDeclaration }) {
  return (
    <Card>
      <Card.Header className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <ShieldCheck size={20} />
          </span>
          <div className="min-w-0">
            <Card.Title>开发者隐私使用声明</Card.Title>
            <Card.Description>
              由插件作者声明其数据收集、本地存储、网络访问和第三方共享情况。
            </Card.Description>
          </div>
        </div>
        <Chip size="sm" color={privacy.declared ? 'success' : 'warning'} variant="soft">
          <Chip.Label>{privacy.declared ? '已声明' : '旧版未声明'}</Chip.Label>
        </Chip>
      </Card.Header>
      <Card.Content className="space-y-4">
        {!privacy.declared && (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>此插件未提供结构化隐私声明</Alert.Title>
              <Alert.Description>
                该插件使用旧版 schema_version 1 清单，以下状态均表示开发者未声明；请自行审查插件代码后再启用。
              </Alert.Description>
            </Alert.Content>
          </Alert>
        )}
        <p className="whitespace-pre-wrap text-sm leading-6">{privacy.summary}</p>

        <div className="grid gap-2 sm:grid-cols-2">
          {PRIVACY_FLAGS.map(({ key, label, trueColor }) => {
            const value = privacy[key];
            const declared = value !== null;
            const color = !declared ? 'default' : value ? trueColor : 'success';
            const text = !declared ? '未声明' : value ? '是' : '否';
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm"
              >
                <span>{label}</span>
                <Chip size="sm" color={color} variant="soft">
                  <Chip.Label>{text}</Chip.Label>
                </Chip>
              </div>
            );
          })}
        </div>

        {privacy.local_data.length > 0 && (
          <div>
            <h4 className="mb-2 text-sm font-medium">本地数据</h4>
            <div className="space-y-2">
              {privacy.local_data.map((item, index) => (
                <div key={`${item.name}-${index}`} className="rounded-xl bg-surface-secondary p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium">{item.name}</span>
                    <Chip size="sm" variant="secondary">
                      <Chip.Label>{LOCAL_DATA_LOCATION_LABELS[item.location] ?? item.location}</Chip.Label>
                    </Chip>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted">{item.purpose}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {privacy.network_destinations.length > 0 && (
          <div>
            <h4 className="mb-2 flex items-center gap-1.5 text-sm font-medium">
              <Globe2 size={15} />网络访问目的地
            </h4>
            <div className="space-y-2">
              {privacy.network_destinations.map((item, index) => (
                <div key={`${item.destination}-${index}`} className="rounded-xl bg-surface-secondary p-3">
                  <div className="flex items-start justify-between gap-2">
                    <code className="min-w-0 break-all font-mono text-xs">{item.destination}</code>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      aria-label={`打开网络目的地 ${item.destination}`}
                      onPress={() => openExternalUrl(item.destination)}
                    >
                      <ExternalLink size={13} />
                    </Button>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted">{item.purpose}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {privacy.third_parties.length > 0 && (
          <div>
            <h4 className="mb-2 text-sm font-medium">第三方共享</h4>
            <div className="space-y-2">
              {privacy.third_parties.map((item, index) => (
                <div key={`${item.name}-${index}`} className="rounded-xl bg-surface-secondary p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium">{item.name}</span>
                    {item.url && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => openExternalUrl(item.url)}
                      >
                        <Link2 size={13} />隐私链接
                      </Button>
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted">{item.purpose}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 text-xs text-muted">
          {privacy.last_updated && <span>声明更新：{privacy.last_updated}</span>}
          {privacy.policy_url && (
            <Button size="sm" variant="ghost" onPress={() => openExternalUrl(privacy.policy_url)}>
              <ExternalLink size={13} />隐私政策
            </Button>
          )}
        </div>

        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>
              以上声明由插件开发者提供，宿主不会验证其完整性或真实性。插件 Python 代码与应用具有相同的本机权限，启用前请确认来源可信。
            </Alert.Description>
          </Alert.Content>
        </Alert>
      </Card.Content>
    </Card>
  );
}

function PluginDetailSkeleton() {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Skeleton className="h-8 w-32 rounded" />
      <div className="flex gap-4">
        <Skeleton className="size-20 rounded-2xl" />
        <div className="flex-1 space-y-3">
          <Skeleton className="h-8 w-1/2 rounded" />
          <Skeleton className="h-4 w-4/5 rounded" />
          <Skeleton className="h-4 w-2/5 rounded" />
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-80 rounded-2xl" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    </div>
  );
}

export default function PluginDetail() {
  const { pluginId: rawPluginId } = useParams();
  const pluginId = decodePluginId(rawPluginId);
  const navigate = useNavigate();
  const [plugin, setPlugin] = useState<Plugin | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [debugTarget, setDebugTarget] = useState<Plugin | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    listPlugins(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.error) throw new Error(result.error);
        const found = (result.plugins ?? []).find((item) => item.id === pluginId) ?? null;
        setPlugin(found);
        if (!found) setError('未找到已安装的插件，可能已被移除。');
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setPlugin(null);
          setError(reason instanceof Error ? reason.message : '插件详情加载失败');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [pluginId, reloadVersion]);

  useEffect(() => {
    const handleRegistryChange = () => setReloadVersion((version) => version + 1);
    window.addEventListener(PLUGIN_REGISTRY_CHANGED_EVENT, handleRegistryChange);
    return () => window.removeEventListener(PLUGIN_REGISTRY_CHANGED_EVENT, handleRegistryChange);
  }, []);

  if (loading && !plugin) return <PluginDetailSkeleton />;

  if (!plugin) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Button size="sm" variant="ghost" onPress={() => navigate('/settings/plugins')}>
          <ArrowLeft size={16} />返回插件管理
        </Button>
        <Card>
          <Card.Content className="flex flex-col items-center gap-4 py-10 text-center">
            <Puzzle size={36} className="text-muted" />
            <div>
              <p className="font-medium">无法显示插件详情</p>
              <p className="mt-1 text-sm text-muted">{error || '插件不存在。'}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="secondary" onPress={() => setReloadVersion((value) => value + 1)}>
                <RefreshCw size={14} />重试
              </Button>
              <Button size="sm" variant="ghost" onPress={() => navigate('/store')}>
                前往资源商店
              </Button>
            </div>
          </Card.Content>
        </Card>
      </div>
    );
  }

  const manifest = plugin.manifest;
  const metadata = manifest?.metadata;
  const privacy = metadata?.privacy;
  const permissions = manifest?.permissions ?? [];
  const contributions = manifest?.contributes ?? {};
  const activeContributions = plugin.contributions;
  const actions = plugin.actions ?? [];
  const pages = [...(contributions.pages ?? []), ...(contributions.resource_pages ?? [])];
  const iconUrl = metadata?.icon ? pluginAssetUrl(plugin.id, metadata.icon, plugin.package_hash) : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button size="sm" variant="ghost" onPress={() => navigate('/settings/plugins')}>
          <ArrowLeft size={16} />返回插件管理
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            isDisabled={!plugin.package_hash}
            onPress={() => copyText(plugin.package_hash ?? '', '包哈希')}
          >
            <Copy size={14} />复制包哈希
          </Button>
          <Button size="sm" variant="secondary" onPress={() => setDebugTarget(plugin)}>
            <Bug size={15} />调试面板
          </Button>
        </div>
      </div>

      {error && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {isPluginError(plugin) && plugin.error && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>插件运行异常</Alert.Title>
            <Alert.Description>{plugin.error}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      <header className="grid gap-5 border-b border-border pb-6 md:grid-cols-[auto_minmax(0,1fr)] md:items-start">
        {iconUrl ? (
          <ImageWithFallback
            src={iconUrl}
            alt={`${metadata?.name || plugin.id} 图标`}
            className="size-20 rounded-2xl object-cover"
            placeholderClassName="size-20 rounded-2xl"
            compact
          />
        ) : (
          <div className="flex size-20 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Puzzle size={38} />
          </div>
        )}
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Chip size="sm" color={pluginStatusColor(plugin)} variant="soft">
              <Chip.Label>{pluginStatusLabel(plugin)}</Chip.Label>
            </Chip>
            {manifest?.version && <Chip size="sm" variant="secondary"><Chip.Label>v{manifest.version}</Chip.Label></Chip>}
            <Chip size="sm" variant="secondary"><Chip.Label>清单格式 v{manifest?.schema_version ?? 2}</Chip.Label></Chip>
            {metadata?.license && <Chip size="sm" variant="secondary"><Chip.Label>{metadata.license}</Chip.Label></Chip>}
            {(metadata?.tags ?? []).map((tag) => (
              <Chip key={tag} size="sm" variant="soft"><Chip.Label>{tag}</Chip.Label></Chip>
            ))}
          </div>
          <div>
            <h1 className="text-2xl font-bold text-pretty sm:text-3xl">{metadata?.name || plugin.id}</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-muted text-pretty">
              {metadata?.summary || metadata?.description || '插件清单未提供简介。'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
            <span className="flex items-center gap-1.5">
              <UserRound size={14} />{metadata?.author?.name || '未知作者'}
            </span>
            <span className="flex items-center gap-1.5">
              <BookOpen size={14} />{metadata?.privacy?.declared ? '含隐私使用声明' : '旧版清单元数据'}
            </span>
            <span className="flex items-center gap-1.5 font-mono text-xs">
              <FileText size={13} />{plugin.id}
            </span>
          </div>
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <div className="min-w-0 space-y-5">
          <Card>
            <Card.Header>
              <Card.Title>插件介绍</Card.Title>
              <Card.Description>开发者提供的功能说明与界面预览。</Card.Description>
            </Card.Header>
            <Card.Content className="space-y-4">
              {metadata?.description ? (
                <MarkdownContent text={metadata.description} />
              ) : (
                <p className="text-sm text-muted">暂无详细说明。</p>
              )}
              {(metadata?.screenshots?.length ?? 0) > 0 && (
                <div>
                  <h4 className="mb-2 text-sm font-medium">界面截图</h4>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {metadata?.screenshots.map((screenshot, index) => (
                      <div key={screenshot} className="overflow-hidden rounded-xl border border-border">
                        <ImageWithFallback
                          src={pluginAssetUrl(plugin.id, screenshot, plugin.package_hash)}
                          alt={`${metadata?.name || plugin.id} 截图 ${index + 1}`}
                          className="h-auto w-full object-cover"
                          placeholderClassName="aspect-video"
                          compact
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card.Content>
          </Card>

          {privacy && <PrivacyDeclarationCard privacy={privacy} />}

          {metadata?.release_notes && (
            <Card>
              <Card.Header>
                <Card.Title>版本更新说明</Card.Title>
              </Card.Header>
              <Card.Content>
                <MarkdownContent text={metadata.release_notes} />
              </Card.Content>
            </Card>
          )}
        </div>

        <div className="min-w-0 space-y-5">
          <Card>
            <Card.Header>
              <Card.Title>开发者与链接</Card.Title>
            </Card.Header>
            <Card.Content className="space-y-4 text-sm">
              <div>
                <p className="text-xs text-muted">开发者</p>
                <p className="mt-1 font-medium">{metadata?.author?.name || '未知'}</p>
                {metadata?.author?.email && (
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                    <Mail size={13} /><span className="break-all">{metadata.author.email}</span>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      aria-label="复制开发者邮箱"
                      onPress={() => copyText(metadata?.author?.email ?? '', '邮箱')}
                    >
                      <Copy size={12} />
                    </Button>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {metadata?.author?.url && (
                  <Button size="sm" variant="secondary" onPress={() => openExternalUrl(metadata.author.url)}>
                    <UserRound size={14} />开发者主页
                  </Button>
                )}
                {metadata?.links?.homepage && (
                  <Button size="sm" variant="secondary" onPress={() => openExternalUrl(metadata.links.homepage)}>
                    <ExternalLink size={14} />项目主页
                  </Button>
                )}
                {metadata?.links?.repository && (
                  <Button size="sm" variant="secondary" onPress={() => openExternalUrl(metadata.links.repository)}>
                    <ExternalLink size={14} />源码仓库
                  </Button>
                )}
                {metadata?.links?.issues && (
                  <Button size="sm" variant="secondary" onPress={() => openExternalUrl(metadata.links.issues)}>
                    <ExternalLink size={14} />问题反馈
                  </Button>
                )}
              </div>
            </Card.Content>
          </Card>

          <Card>
            <Card.Header>
              <Card.Title>插件信息</Card.Title>
            </Card.Header>
            <Card.Content>
              <dl className="grid gap-3 text-sm">
                <div>
                  <dt className="text-muted">插件 ID</dt>
                  <dd className="flex items-center gap-1.5">
                    <span className="min-w-0 break-all font-mono text-xs">{plugin.id}</span>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      className="shrink-0"
                      aria-label="复制插件 ID"
                      onPress={() => copyText(plugin.id, '插件 ID')}
                    >
                      <Copy size={12} />
                    </Button>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">入口模块</dt>
                  <dd className="break-all font-mono text-xs">{manifest?.entrypoint || '-'}</dd>
                </div>
                <div>
                  <dt className="text-muted">包 SHA-256</dt>
                  <dd className="break-all font-mono text-xs">{plugin.package_hash || '不可用'}</dd>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <dt className="text-muted">安装时间</dt>
                    <dd>{formatPluginDateTime(plugin.installed_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">最近更新</dt>
                    <dd>{formatPluginDateTime(plugin.updated_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">安装体积</dt>
                    <dd>{formatPluginBytes(plugin.installed_size_bytes)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">来源</dt>
                    <dd className="break-all">{plugin.source || '已安装'}</dd>
                  </div>
                </div>
                <div>
                  <dt className="text-muted">许可协议</dt>
                  <dd>{metadata?.license || '未声明'}</dd>
                </div>
              </dl>
            </Card.Content>
          </Card>

          <Card>
            <Card.Header>
              <Card.Title>权限与能力</Card.Title>
            </Card.Header>
            <Card.Content className="space-y-4">
              <div>
                <h4 className="mb-2 text-sm font-medium">界面权限</h4>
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
                {permissions.some((permission) => ELEVATED_PLUGIN_PERMISSIONS[permission]) && (
                  <p className="mt-2 flex items-start gap-2 text-xs text-warning">
                    <ShieldAlert size={14} className="mt-0.5 shrink-0" />
                    此插件可影响全局样式、主题或悬浮界面，请确认来源可信。
                  </p>
                )}
              </div>

              <div>
                <h4 className="mb-2 text-sm font-medium">声明的扩展点</h4>
                {CONTRIBUTION_LABELS.some(({ kind }) => (contributions[kind]?.length ?? 0) > 0) ? (
                  <div className="flex flex-wrap gap-2">
                    {CONTRIBUTION_LABELS.map(({ kind, label }) => {
                      const count = contributions[kind]?.length ?? 0;
                      if (count === 0) return null;
                      const activeCount = activeContributions[kind]?.length ?? 0;
                      return (
                        <Chip key={kind} size="sm" variant="secondary">
                          <Chip.Label>{label} ×{count}{plugin.status === 'started' ? `（已加载 ${activeCount}）` : ''}</Chip.Label>
                        </Chip>
                      );
                    })}
                  </div>
                ) : <p className="text-sm text-muted">未声明界面或样式扩展。</p>}
              </div>

              {pages.length > 0 && (
                <div>
                  <h4 className="mb-2 text-sm font-medium">插件页面</h4>
                  <div className="flex flex-wrap gap-2">
                    {pages.map((page) => (
                      <Button
                        key={`${page.route}-${page.id}`}
                        size="sm"
                        variant="secondary"
                        isDisabled={plugin.status !== 'started' || isPluginError(plugin)}
                        onPress={() => navigate(page.route)}
                      >
                        {page.label}
                      </Button>
                    ))}
                  </div>
                  {plugin.status !== 'started' && (
                    <p className="mt-1 text-xs text-muted">启用并成功启动插件后可在应用内打开这些页面。</p>
                  )}
                </div>
              )}

              <div>
                <h4 className="mb-2 text-sm font-medium">已注册动作</h4>
                <p className="break-all font-mono text-xs text-muted">
                  {actions.length > 0 ? actions.join('、') : plugin.status === 'started' ? '无' : '启用插件后显示'}
                </p>
              </div>
            </Card.Content>
          </Card>
        </div>
      </div>

      <PluginDebugDialog plugin={debugTarget} onClose={() => setDebugTarget(null)} />
    </div>
  );
}
