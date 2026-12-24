import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Chip,
  Modal,
  ScrollShadow,
  Spinner,
  toast,
} from '@heroui/react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BellOff,
  Clock3,
  ExternalLink,
  Megaphone,
  Puzzle,
  RefreshCw,
  Store as StoreIcon,
} from 'lucide-react';
import {
  dismissAnnouncement,
  getAnnouncements,
  openUrl,
  PLUGIN_REGISTRY_CHANGED_EVENT,
} from '@/api/backend';
import type { AnnouncementItem } from '@/types';

const PRIORITY_META: Record<AnnouncementItem['priority'], { label: string; color: 'danger' | 'accent' | 'default' }> = {
  high: { label: '重要', color: 'danger' },
  normal: { label: '普通', color: 'accent' },
  low: { label: '低', color: 'default' },
};

interface AnnouncementContextValue {
  announcements: AnnouncementItem[];
  loading: boolean;
  error: string | null;
  dismissingId: string | null;
  selected: AnnouncementItem | null;
  refresh: () => Promise<void>;
  dismiss: (announcement: AnnouncementItem, days: number | null) => Promise<void>;
  openAnnouncement: (announcement: AnnouncementItem) => void;
  closeAnnouncement: () => void;
}

const AnnouncementContext = createContext<AnnouncementContextValue | null>(null);

function openExternalUrl(url?: string | null): void {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) void openUrl(url);
}

function formatAnnouncementTime(value?: string | null): string {
  if (!value) return '';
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

function sourceLabel(announcement: AnnouncementItem): string {
  if (announcement.source === 'plugin') {
    return `插件 · ${announcement.plugin_name || announcement.plugin_id || '未知插件'}`;
  }
  return '资源仓库';
}

function AnnouncementMarkdown({ text }: { text: string }) {
  if (!text.trim()) return <p className="text-sm text-muted">暂无公告正文。</p>;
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

export function AnnouncementProvider({ children }: { children: React.ReactNode }) {
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<AnnouncementItem | null>(null);
  const autoPopupShown = useRef(false);

  const loadAnnouncements = useCallback(async (refresh = false, signal?: AbortSignal) => {
    setLoading(true);
    try {
      const result = await getAnnouncements(refresh, false, signal);
      if (result.state === 'error' || result.error) throw new Error(result.error || '公告加载失败');
      if (signal?.aborted) return;
      const items = result.announcements ?? [];
      setAnnouncements(items);
      setError(null);
      if (!autoPopupShown.current) {
        const important = items.find((item) => item.priority === 'high');
        if (important) {
          autoPopupShown.current = true;
          setSelected(important);
        }
      }
    } catch (reason) {
      if (signal?.aborted) return;
      setError(reason instanceof Error ? reason.message : '公告加载失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadAnnouncements(false, controller.signal);
    return () => controller.abort();
  }, [loadAnnouncements]);

  useEffect(() => {
    const handleRegistryChange = () => {
      void loadAnnouncements(false);
    };
    window.addEventListener(PLUGIN_REGISTRY_CHANGED_EVENT, handleRegistryChange);
    return () => window.removeEventListener(PLUGIN_REGISTRY_CHANGED_EVENT, handleRegistryChange);
  }, [loadAnnouncements]);

  const refresh = useCallback(async () => {
    await loadAnnouncements(true);
  }, [loadAnnouncements]);

  const dismiss = useCallback(async (announcement: AnnouncementItem, days: number | null) => {
    const until = days === null
      ? null
      : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    setDismissingId(announcement.id);
    try {
      const result = await dismissAnnouncement(announcement.id, until);
      if (result.error || result.status === 'error') {
        throw new Error(result.error || '设置不再提醒失败');
      }
      setAnnouncements((current) => current.filter((item) => item.id !== announcement.id));
      setSelected((current) => (current?.id === announcement.id ? null : current));
      toast.success(
        days === null ? '不再提醒此公告' : `将在 ${days} 天后重新提醒`,
        { description: announcement.title, timeout: 3000 },
      );
    } catch (reason) {
      toast.danger('设置不再提醒失败', {
        description: reason instanceof Error ? reason.message : '无法保存公告提醒设置',
        timeout: 3000,
      });
    } finally {
      setDismissingId(null);
    }
  }, []);

  const openAnnouncement = useCallback((announcement: AnnouncementItem) => {
    setSelected(announcement);
  }, []);

  const closeAnnouncement = useCallback(() => {
    setSelected(null);
  }, []);

  return (
    <AnnouncementContext.Provider
      value={{
        announcements,
        loading,
        error,
        dismissingId,
        selected,
        refresh,
        dismiss,
        openAnnouncement,
        closeAnnouncement,
      }}
    >
      {children}
      <AnnouncementDetailModal />
    </AnnouncementContext.Provider>
  );
}

export function useAnnouncements(): AnnouncementContextValue {
  const context = useContext(AnnouncementContext);
  if (!context) throw new Error('useAnnouncements must be used within AnnouncementProvider');
  return context;
}

function AnnouncementDetailModal() {
  const {
    selected,
    dismissingId,
    dismiss,
    closeAnnouncement,
  } = useAnnouncements();
  const priority = selected ? PRIORITY_META[selected.priority] : PRIORITY_META.normal;
  const busy = selected ? dismissingId === selected.id : false;

  return (
    <Modal.Backdrop isOpen={selected !== null} onOpenChange={(open) => !open && closeAnnouncement()}>
      <Modal.Container size="lg">
        <Modal.Dialog>
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-accent-soft text-accent">
              <Megaphone className="size-5" />
            </Modal.Icon>
            <div className="min-w-0">
              <Modal.Heading>{selected?.title || '公告'}</Modal.Heading>
              {selected && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <Chip size="sm" color={priority.color} variant="soft">
                    <Chip.Label>{priority.label}</Chip.Label>
                  </Chip>
                  <Chip size="sm" variant="secondary">
                    {selected.source === 'plugin' ? <Puzzle size={12} /> : <StoreIcon size={12} />}
                    <Chip.Label>{sourceLabel(selected)}</Chip.Label>
                  </Chip>
                  {selected.publish_date && <span>发布：{formatAnnouncementTime(selected.publish_date)}</span>}
                  {selected.expiry_date && <span>截止：{formatAnnouncementTime(selected.expiry_date)}</span>}
                </div>
              )}
            </div>
          </Modal.Header>
          <Modal.Body>
            {selected && (
              <ScrollShadow className="max-h-[55vh]">
                <div className="space-y-4 pr-2">
                  <AnnouncementMarkdown text={selected.content_markdown} />
                  {selected.action_url && (
                    <Button size="sm" variant="secondary" onPress={() => openExternalUrl(selected.action_url)}>
                      <ExternalLink size={14} />{selected.action_text || '查看详情'}
                    </Button>
                  )}
                </div>
              </ScrollShadow>
            )}
          </Modal.Body>
          <Modal.Footer className="flex-wrap">
            <Button size="sm" variant="ghost" onPress={closeAnnouncement}>
              关闭
            </Button>
            {selected && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={busy}
                  onPress={() => void dismiss(selected, 7)}
                >
                  <Clock3 size={14} />7 天内不再提醒
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  isDisabled={busy}
                  onPress={() => void dismiss(selected, null)}
                >
                  {busy ? <Spinner color="current" size="sm" /> : <BellOff size={14} />}
                  不再提醒
                </Button>
              </>
            )}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

export function AnnouncementBanner() {
  const {
    announcements,
    openAnnouncement,
    dismiss,
    dismissingId,
  } = useAnnouncements();
  if (announcements.length === 0) return null;
  const current = announcements[0];
  const priority = PRIORITY_META[current.priority];
  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-secondary px-3 py-2 text-sm"
      role="status"
      aria-live="polite"
    >
      <Megaphone size={16} className="shrink-0 text-accent" aria-hidden="true" />
      <Chip size="sm" color={priority.color} variant="soft">
        <Chip.Label>{priority.label}</Chip.Label>
      </Chip>
      <Chip size="sm" variant="secondary">
        <Chip.Label>{sourceLabel(current)}</Chip.Label>
      </Chip>
      <button
        type="button"
        className="min-w-0 flex-1 truncate text-left font-medium hover:underline"
        onClick={() => openAnnouncement(current)}
      >
        {current.title}
      </button>
      {announcements.length > 1 && (
        <Chip size="sm" variant="secondary"><Chip.Label>+{announcements.length - 1}</Chip.Label></Chip>
      )}
      <Button size="sm" variant="ghost" onPress={() => openAnnouncement(current)}>
        查看
      </Button>
      <Button
        size="sm"
        variant="ghost"
        isDisabled={dismissingId === current.id}
        onPress={() => void dismiss(current, null)}
      >
        <BellOff size={13} />不再提醒
      </Button>
    </div>
  );
}

export function AnnouncementsPanel() {
  const {
    announcements,
    loading,
    error,
    dismissingId,
    refresh,
    dismiss,
    openAnnouncement,
  } = useAnnouncements();

  if (!loading && !error && announcements.length === 0) return null;

  return (
    <Card className="shrink-0">
      <Card.Header className="flex-row items-center justify-between gap-2 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Megaphone size={17} className="shrink-0 text-accent" />
          <Card.Title className="text-base">公告</Card.Title>
          {announcements.length > 0 && <Chip size="sm" variant="secondary">{announcements.length}</Chip>}
        </div>
        <Button
          isIconOnly
          size="sm"
          variant="ghost"
          aria-label="刷新公告"
          isPending={loading}
          onPress={() => void refresh()}
        >
          <RefreshCw size={14} />
        </Button>
      </Card.Header>
      <Card.Content className="px-4 pb-3">
        {error && announcements.length === 0 ? (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>公告暂时无法加载：{error}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : loading && announcements.length === 0 ? (
          <div className="flex items-center gap-2 py-2 text-sm text-muted">
            <Spinner size="sm" />正在加载公告...
          </div>
        ) : (
          <ScrollShadow className="max-h-36 space-y-2">
            {announcements.map((announcement) => {
              const priority = PRIORITY_META[announcement.priority];
              const busy = dismissingId === announcement.id;
              return (
                <div
                  key={announcement.id}
                  className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-secondary px-3 py-2"
                >
                  <Chip size="sm" color={priority.color} variant="soft">
                    <Chip.Label>{priority.label}</Chip.Label>
                  </Chip>
                  <Chip size="sm" variant="secondary">
                    {announcement.source === 'plugin' ? <Puzzle size={12} /> : <StoreIcon size={12} />}
                    <Chip.Label>{sourceLabel(announcement)}</Chip.Label>
                  </Chip>
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left text-sm font-medium hover:underline"
                    onClick={() => openAnnouncement(announcement)}
                  >
                    {announcement.title}
                  </button>
                  <Button size="sm" variant="ghost" onPress={() => openAnnouncement(announcement)}>
                    查看
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    isDisabled={busy}
                    aria-label={`7 天内不再提醒：${announcement.title}`}
                    onPress={() => void dismiss(announcement, 7)}
                  >
                    <Clock3 size={13} />7 天内不再提醒
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    isDisabled={busy}
                    aria-label={`不再提醒：${announcement.title}`}
                    onPress={() => void dismiss(announcement, null)}
                  >
                    <BellOff size={13} />不再提醒
                  </Button>
                </div>
              );
            })}
          </ScrollShadow>
        )}
      </Card.Content>
    </Card>
  );
}
