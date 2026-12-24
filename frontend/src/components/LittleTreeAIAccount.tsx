import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Avatar,
  Button,
  Chip,
  Modal,
  ProgressBar,
  Separator,
  Spinner,
  toast,
} from '@heroui/react';
import {
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  Copy,
  ExternalLink,
  LogIn,
  LogOut,
  RefreshCw,
  Sprout,
  Wallet,
} from 'lucide-react';
import {
  checkinLittleTreeAI,
  copyToClipboard,
  getLittleTreeAIAvatar,
  getLittleTreeAILoginState,
  getLittleTreeAIStatus,
  logoutLittleTreeAI,
  openUrl,
  startLittleTreeAILogin,
  syncLittleTreeAIModels,
} from '@/api/backend';
import type {
  LittleTreeAILoginState,
  LittleTreeAILoginStart,
  LittleTreeAIStatus,
} from '@/api/backend';

const LOGIN_POLL_MS = 1200;
const AVATAR_CACHE_MS = 5 * 60 * 1000;

let cachedStatus: LittleTreeAIStatus | null = null;
let cachedAvatar: string | null = null;
let cachedAvatarAt = 0;

function formatNumber(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function objectValue(source: unknown, key: string): unknown {
  return source && typeof source === 'object' ? (source as Record<string, unknown>)[key] : undefined;
}

function displayText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (value && typeof value === 'object') {
    const candidate = objectValue(value, 'text')
      ?? objectValue(value, 'content')
      ?? objectValue(value, 'summary')
      ?? objectValue(value, 'description')
      ?? objectValue(value, 'name')
      ?? objectValue(value, 'label')
      ?? objectValue(value, 'level');
    if (typeof candidate === 'string' || typeof candidate === 'number') return String(candidate);
  }
  return '';
}

function quotaProgress(quota: LittleTreeAIStatus['quota']): number {
  const remaining = Number(quota?.quota);
  const used = Number(quota?.used_quota);
  if (!Number.isFinite(remaining) || !Number.isFinite(used) || remaining + used <= 0) return 0;
  return Math.min(100, Math.max(0, (used / (remaining + used)) * 100));
}

export default function LittleTreeAIAccount({ onModelsSynced, providerModelCount }: {
  onModelsSynced: () => void | Promise<void>;
  providerModelCount: number;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<LittleTreeAIStatus | null>(cachedStatus);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(cachedAvatar);
  const [loading, setLoading] = useState(cachedStatus === null);
  const [busy, setBusy] = useState(false);
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [error, setError] = useState('');
  const [login, setLogin] = useState<LittleTreeAILoginStart | null>(null);
  const [loginState, setLoginState] = useState<LittleTreeAILoginState | null>(null);
  const requestIdRef = useRef(0);

  const refreshAccount = useCallback(async (options: {
    syncModels?: boolean;
    force?: boolean;
  } = {}) => {
    const { syncModels = false, force = false } = options;
    const requestId = ++requestIdRef.current;
    const nextStatus = await getLittleTreeAIStatus(force);
    if (requestId !== requestIdRef.current) return;
    cachedStatus = nextStatus;
    setStatus(nextStatus);
    if (!nextStatus.connected) {
      cachedAvatar = null;
      cachedAvatarAt = 0;
      setAvatarUrl(null);
      return;
    }
    if (!cachedAvatar || Date.now() - cachedAvatarAt > AVATAR_CACHE_MS) {
      try {
        const avatar = await getLittleTreeAIAvatar();
        cachedAvatar = avatar?.data_url || null;
        cachedAvatarAt = Date.now();
      } catch {
        // Keep the previous avatar when the optional avatar endpoint fails.
      }
      setAvatarUrl(cachedAvatar);
    } else {
      setAvatarUrl(cachedAvatar);
    }
    if (!syncModels) return;
    try {
      await syncLittleTreeAIModels();
      await onModelsSynced();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Little Tree AI 生图模型同步失败');
      throw reason;
    }
  }, [onModelsSynced]);

  useEffect(() => {
    let cancelled = false;
    refreshAccount()
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'Little Tree AI 状态加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [refreshAccount]);

  useEffect(() => {
    if (loginState?.status !== 'pending') return undefined;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const nextState = await getLittleTreeAILoginState();
        if (cancelled) return;
        setLoginState(nextState);
        if (nextState.status === 'authorized' || nextState.connected) {
          window.clearInterval(timer);
          setLoginState({ ...nextState, status: 'authorized' });
          setBusy(false);
          setLoading(true);
          try {
            await refreshAccount({ syncModels: true, force: true });
            if (!cancelled) {
              setLogin(null);
              toast.success('已登录 Little Tree AI', { timeout: 3000 });
            }
          } catch (reason) {
            if (!cancelled) setError(reason instanceof Error ? reason.message : '账号信息加载失败');
          } finally {
            if (!cancelled) setLoading(false);
          }
        } else if (nextState.status === 'error') {
          window.clearInterval(timer);
          setError(nextState.message);
          setBusy(false);
        }
      } catch (reason) {
        if (cancelled) return;
        window.clearInterval(timer);
        setError(reason instanceof Error ? reason.message : '登录状态查询失败');
        setBusy(false);
      }
    }, LOGIN_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loginState?.status, refreshAccount]);

  const handleLogin = async () => {
    setBusy(true);
    setError('');
    setLoginState({ status: 'pending', message: '等待浏览器授权', connected: false });
    try {
      const started = await startLittleTreeAILogin();
      setLogin(started);
      setLoginState({ status: 'pending', message: '等待浏览器授权', connected: false });
    } catch (reason) {
      setBusy(false);
      setLoginState(null);
      setError(reason instanceof Error ? reason.message : '无法发起 Little Tree AI 登录');
    }
  };

  const handleCancelLogin = async () => {
    try {
      await logoutLittleTreeAI();
    } catch {
      // The local callback server still needs to stop even if revoke failed.
    }
    setLogin(null);
    setLoginState(null);
    setBusy(false);
    toast.info('已取消登录', { timeout: 2000 });
  };

  const handleRefresh = async () => {
    setBusy(true);
    setError('');
    try {
      await refreshAccount({ syncModels: true, force: true });
      toast.success('账号与生图模型已刷新', { timeout: 2500 });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '刷新失败');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    try {
      await logoutLittleTreeAI();
      const nextStatus = { connected: false, redirect_uri: status?.redirect_uri };
      cachedStatus = nextStatus;
      cachedAvatar = null;
      cachedAvatarAt = 0;
      setStatus(nextStatus);
      setAvatarUrl(null);
      setLogin(null);
      setLoginState(null);
      await onModelsSynced();
      toast.success('已退出 Little Tree AI', { timeout: 2500 });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '退出登录失败');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckin = async () => {
    setCheckinBusy(true);
    setError('');
    try {
      const result = await checkinLittleTreeAI('zh');
      const stats = objectValue(result, 'stats');
      const days = objectValue(stats, 'consecutive_days');
      const award = Number(objectValue(result, 'quota_awarded'));
      const already = Boolean(objectValue(result, 'already_checked_in'));
      if (already) {
        toast.info('今天已经签到过了', {
          description: Number.isFinite(award) && award > 0 ? `本次奖励 ${formatNumber(award)}` : undefined,
          timeout: 3000,
        });
      } else {
        toast.success('签到成功', {
          description: [
            Number.isFinite(award) && award > 0 ? `获得 ${formatNumber(award)} 额度` : '',
            days !== undefined ? `连续签到 ${formatNumber(days)} 天` : '',
          ].filter(Boolean).join(' · ') || undefined,
          timeout: 3500,
        });
      }
      await refreshAccount({ force: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '签到失败');
    } finally {
      setCheckinBusy(false);
    }
  };

  const user = status?.user;
  const quota = status?.quota;
  const checkin = status?.checkin;
  const stats = objectValue(checkin, 'stats');
  const checkedToday = Boolean(
    objectValue(stats, 'checked_in_today')
    ?? objectValue(checkin, 'checked_in_today')
    ?? objectValue(checkin, 'already_checked_in'),
  );
  const consecutiveDays = objectValue(stats, 'consecutive_days') ?? objectValue(checkin, 'consecutive_days');
  const quoteText = displayText(objectValue(checkin, 'quote'));
  const quoteSource = displayText(objectValue(objectValue(checkin, 'quote'), 'source'));
  const fortuneText = displayText(objectValue(checkin, 'fortune'));
  const displayName = user?.name || user?.preferred_username || 'Little Tree AI';
  const initial = (user?.preferred_username || user?.name || 'LT').slice(0, 2).toUpperCase();
  const callbackUri = status?.redirect_uri || login?.redirect_uri || '';
  const pending = loginState?.status === 'pending';

  const handleCopyCallback = async () => {
    if (!callbackUri) return;
    try {
      await copyToClipboard(callbackUri);
      toast.success('回调地址已复制', { timeout: 2000 });
    } catch {
      toast.danger('复制回调地址失败', { timeout: 0 });
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant={status?.connected ? 'ghost' : 'secondary'}
        onPress={() => setOpen(true)}
        aria-label={status?.connected ? `打开 ${displayName} 的小树 AI 账户` : '登录小树 AI'}
      >
        {loading && !status ? (
          <Spinner size="sm" color="current" />
        ) : status?.connected ? (
          <Avatar className="size-5">
            {avatarUrl ? <Avatar.Image alt={displayName} src={avatarUrl} /> : null}
            <Avatar.Fallback className="text-[10px]">{initial}</Avatar.Fallback>
          </Avatar>
        ) : (
          <Sprout size={15} />
        )}
        <span className="max-w-32 truncate">
          {status?.connected ? displayName : pending ? '等待授权' : '登录小树 AI'}
        </span>
        {status?.connected && <CheckCircle2 size={12} className="text-success" />}
      </Button>

      <Modal.Backdrop
        isOpen={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            void refreshAccount({ force: true }).catch((reason: unknown) => {
              setError(reason instanceof Error ? reason.message : 'Little Tree AI 状态刷新失败');
            });
          }
        }}
      >
        <Modal.Container size="md">
          <Modal.Dialog className="sm:max-w-lg">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
                <Sprout size={20} />
              </Modal.Icon>
              <Modal.Heading>小树 AI 账户</Modal.Heading>
              <p className="text-sm text-muted">
                {status?.connected ? '账号、额度与每日签到' : '登录后即可使用账号额度生成图片'}
              </p>
            </Modal.Header>
            <Modal.Body>
              <div className="space-y-4">
                {error && (
                  <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/5 p-3">
                    <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger" />
                    <p className="min-w-0 flex-1 break-words text-xs text-muted">{error}</p>
                    <Button size="sm" variant="ghost" onPress={() => setError('')}>关闭</Button>
                  </div>
                )}

                {!status?.connected ? (
                  <>
                    <div className="flex items-start gap-3 rounded-lg bg-surface-secondary p-4">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-background">
                        <Sprout size={22} className="text-primary" />
                      </div>
                      <p className="text-xs leading-5 text-muted">
                        通过浏览器完成 OAuth 授权，应用不会读取或保存账号密码。登录后会自动同步可用的生图模型。
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button onPress={() => void handleLogin()} isDisabled={busy || pending}>
                        {busy || pending ? <Spinner size="sm" color="current" /> : <LogIn size={15} />}
                        {pending ? '等待浏览器授权' : '登录 Little Tree AI'}
                      </Button>
                      {pending && login && (
                        <Button variant="secondary" onPress={() => void openUrl(login.authorization_url)}>
                          <ExternalLink size={14} /> 重新打开授权页
                        </Button>
                      )}
                      {pending && (
                        <Button variant="ghost" onPress={() => void handleCancelLogin()}>取消登录</Button>
                      )}
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs text-muted">OAuth 回调地址：</p>
                      <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                        <code className="min-w-0 flex-1 break-all text-xs">{callbackUri}</code>
                        <Button isIconOnly size="sm" variant="ghost" aria-label="复制回调地址" onPress={() => void handleCopyCallback()} isDisabled={!callbackUri}>
                          <Copy size={14} />
                        </Button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-3">
                      <Avatar className="size-12">
                        {avatarUrl ? <Avatar.Image alt={displayName} src={avatarUrl} /> : null}
                        <Avatar.Fallback className="text-base">{initial}</Avatar.Fallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-base font-semibold">{displayName}</span>
                          {user?.group && <Chip size="sm" variant="soft"><Chip.Label>{user.group}</Chip.Label></Chip>}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                          {user?.preferred_username && <span>@{user.preferred_username}</span>}
                          {user?.sub && <span>UID {user.sub}</span>}
                        </div>
                      </div>
                    </div>

                    <Separator />

                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <Wallet size={15} className="text-primary" />
                        <span className="text-sm font-semibold">余额与额度</span>
                      </div>
                      <div className="flex items-end justify-between gap-3">
                        <div>
                          <p className="text-xs text-muted">剩余额度</p>
                          <p className="text-2xl font-semibold tabular-nums">{formatNumber(quota?.quota)}</p>
                        </div>
                        <p className="text-xs text-muted">已用 {formatNumber(quota?.used_quota)} · 请求 {formatNumber(quota?.request_count)} 次</p>
                      </div>
                      <ProgressBar aria-label="额度使用进度" value={quotaProgress(quota)}>
                        <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
                      </ProgressBar>
                    </div>

                    <Separator />

                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <CalendarCheck size={15} className="text-primary" />
                          <span className="text-sm font-semibold">每日签到</span>
                        </div>
                        <Chip size="sm" color={checkedToday ? 'success' : 'warning'} variant="soft">
                          <Chip.Label>{checkedToday ? '今日已签到' : '今日未签到'}</Chip.Label>
                        </Chip>
                      </div>
                      <div className="flex items-end justify-between gap-3">
                        <p className="text-sm text-muted">
                          连续签到 <span className="font-semibold text-foreground tabular-nums">{formatNumber(consecutiveDays)}</span> 天
                        </p>
                        <Button size="sm" onPress={() => void handleCheckin()} isDisabled={checkinBusy || checkedToday}>
                          {checkinBusy ? <Spinner size="sm" color="current" /> : <CalendarCheck size={14} />}
                          {checkedToday ? '已签到' : '立即签到'}
                        </Button>
                      </div>
                      {(fortuneText || quoteText) && (
                        <div className="space-y-1.5 rounded-lg bg-surface-secondary p-3 text-xs leading-relaxed text-muted">
                          {fortuneText && <p><span className="font-medium text-foreground">今日运势：</span>{fortuneText}</p>}
                          {quoteText && <p><span className="font-medium text-foreground">每日一句：</span>{quoteText}{quoteSource ? ` · ${quoteSource}` : ''}</p>}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted">
                      <span>已同步 {providerModelCount} 个生图模型</span>
                      <Button size="sm" variant="secondary" onPress={() => void handleRefresh()} isDisabled={busy}>
                        {busy ? <Spinner size="sm" color="current" /> : <RefreshCw size={14} />}
                        刷新
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </Modal.Body>
            <Modal.Footer>
              <Button variant="ghost" onPress={() => setOpen(false)}>关闭</Button>
              {status?.connected && (
                <Button variant="danger" onPress={() => void handleLogout()} isDisabled={busy}>
                  {busy ? <Spinner size="sm" color="current" /> : <LogOut size={14} />}
                  退出登录
                </Button>
              )}
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}
