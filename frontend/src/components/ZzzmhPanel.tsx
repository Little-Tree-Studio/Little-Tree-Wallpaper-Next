import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Chip, Input, Label, ListBox, Select, Separator, Skeleton, Spinner, Tooltip, toast } from '@heroui/react';
import { Download, Heart, Image as ImageIcon, RefreshCw, Search, X } from 'lucide-react';
import { addFavorite, downloadWithProgress, getZzzmhWallpaper, queryZzzmhWallpapers } from '@/api/backend';
import ImageWithFallback from '@/components/ImageWithFallback';
import { useImageViewer } from '@/components/ImageViewer';
import { useSetWallpaper } from '@/components/WallpaperSetter';
import { logError } from '@/lib/log';
import type { SniffedImage } from '@/types';

type ZzzmhCategory = '' | '摄影' | '二次元';
const CATEGORY_NAMES: Array<Exclude<ZzzmhCategory, ''>> = ['摄影', '二次元'];
const SUBTYPES: Record<Exclude<ZzzmhCategory, ''>, string[]> = {
  摄影: ['人物', '风景', '动物', '食物'],
  二次元: ['华丽', '厚涂', '浓彩', '水彩', '质感'],
};
const SORTS = [
  { id: 'rec', label: '综合推荐' },
  { id: 'top', label: '评分最高' },
  { id: 'hot', label: '最受欢迎' },
  { id: 'new', label: '最新上传' },
];

function ZzzmhGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 8 }).map((_, index) => (
        <Card key={index} className="gap-0 overflow-hidden p-0">
          <Skeleton className="aspect-[16/10] w-full rounded-none" />
          <div className="space-y-2 p-3">
            <Skeleton className="h-4 w-4/5 rounded" />
            <Skeleton className="h-3 w-2/5 rounded" />
          </div>
        </Card>
      ))}
    </div>
  );
}

interface ZzzmhPanelCache {
  query: string;
  category: ZzzmhCategory;
  subcategory: string;
  sort: string;
  items: SniffedImage[];
  total: number;
  nextOffset: number | null;
  hasMore: boolean;
  scrollY: number;
}

let _panelCache: ZzzmhPanelCache | null = null;
let _panelCacheAt = 0;
const PANEL_CACHE_TTL_MS = 10 * 60 * 1000;

function getScrollTop(): number {
  const container = document.querySelector('[class*="scroll-shadow--vertical"]');
  return container ? container.scrollTop : window.scrollY;
}

function setScrollTop(y: number): void {
  const container = document.querySelector('[class*="scroll-shadow--vertical"]');
  if (container) container.scrollTop = y;
  else window.scrollTo({ top: y });
}

export default function ZzzmhPanel({ active }: { active: boolean }) {
  const { openSetWallpaper } = useSetWallpaper();
  const { openViewer } = useImageViewer();
  const initialCacheRef = useRef(
    _panelCache && Date.now() - _panelCacheAt <= PANEL_CACHE_TTL_MS ? _panelCache : null
  );
  const initialCache = initialCacheRef.current;

  const [query, setQuery] = useState(initialCache?.query ?? '');
  const [queryInput, setQueryInput] = useState(initialCache?.query ?? '');
  const [category, setCategory] = useState<ZzzmhCategory>(initialCache?.category ?? '');
  const [subcategory, setSubcategory] = useState(initialCache?.subcategory ?? '');
  const [sort, setSort] = useState(initialCache?.sort ?? 'rec');
  const [items, setItems] = useState<SniffedImage[]>(initialCache?.items ?? []);
  const [total, setTotal] = useState(initialCache?.total ?? 0);
  const [nextOffset, setNextOffset] = useState<number | null>(initialCache?.nextOffset ?? null);
  const [hasMore, setHasMore] = useState(initialCache?.hasMore ?? false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const skipReloadRef = useRef(Boolean(initialCache && initialCache.items.length > 0));
  const stateRef = useRef({ query, category, subcategory, sort, items, total, nextOffset, hasMore });
  stateRef.current = { query, category, subcategory, sort, items, total, nextOffset, hasMore };

  const load = useCallback(async (offset: number, append: boolean) => {
    const requestId = ++requestIdRef.current;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError('');
    try {
      const page = await queryZzzmhWallpapers(query, category, subcategory, offset, sort);
      if (requestId !== requestIdRef.current) return;
      setItems((current) => (append ? [...current, ...page.items] : page.items));
      setTotal(page.total);
      setNextOffset(page.next);
      setHasMore(page.has_more);
    } catch (reason) {
      if (requestId !== requestIdRef.current) return;
      logError('Zzzmh wallpapers load failed', reason);
      setError(reason instanceof Error ? reason.message : '极简壁纸加载失败');
      if (!append) {
        setItems([]);
        setTotal(0);
        setNextOffset(null);
        setHasMore(false);
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [query, category, subcategory, sort]);

  useEffect(() => {
    if (!active) return;
    if (skipReloadRef.current) {
      skipReloadRef.current = false;
      const cachedY = initialCacheRef.current?.scrollY ?? 0;
      requestAnimationFrame(() => setScrollTop(cachedY));
      return;
    }
    setItems([]);
    setTotal(0);
    setNextOffset(null);
    setHasMore(false);
    void load(0, false);
  }, [active, load]);

  useEffect(() => {
    return () => {
      _panelCache = { ...stateRef.current, scrollY: getScrollTop() };
      _panelCacheAt = Date.now();
    };
  }, []);

  const selectCategory = (next: ZzzmhCategory) => {
    if (!query && category === next) return;
    setQuery('');
    setQueryInput('');
    setCategory(next);
    setSubcategory('');
  };

  const selectSubcategory = (next: string) => {
    if (!query && subcategory === next) return;
    setQuery('');
    setQueryInput('');
    setSubcategory(next);
  };

  const submitSearch = () => {
    const term = queryInput.trim();
    if (!category && !subcategory && term === query) {
      void load(0, false);
      return;
    }
    setCategory('');
    setSubcategory('');
    setQuery(term);
  };

  const clearSearch = () => {
    setQueryInput('');
    setQuery('');
  };

  const resolveDetail = async (item: SniffedImage): Promise<SniffedImage | null> => {
    const pid = item.pid || item.id.replace(/^zzzmh:/, '');
    setPendingId(item.id);
    try {
      return await getZzzmhWallpaper(pid);
    } catch (reason) {
      logError('Zzzmh wallpaper detail failed', reason);
      toast.danger('获取壁纸详情失败', {
        description: reason instanceof Error ? reason.message : '请稍后重试',
        timeout: 0,
      });
      return null;
    } finally {
      setPendingId((current) => (current === item.id ? null : current));
    }
  };

  const handleView = async (item: SniffedImage) => {
    const detail = await resolveDetail(item);
    if (!detail) return;
    openViewer(
      [
        {
          src: detail.url,
          title: detail.title || item.title || '极简壁纸',
          description: detail.category ? `分类：${detail.category}` : '',
          source_url: detail.source_url || detail.url,
          source_page_url: detail.source_page_url,
          source_type: 'builtin.zzzmh',
          source_name: '极简壁纸',
          preview_url: detail.preview_url || item.preview_url,
          tags: detail.tags || [],
        },
      ],
      0,
    );
  };

  const handleSetWallpaper = async (item: SniffedImage) => {
    const detail = await resolveDetail(item);
    if (!detail) return;
    void openSetWallpaper({
      url: detail.url,
      filename: detail.filename,
      title: detail.title || item.title || '极简壁纸',
      preview_url: detail.preview_url || item.preview_url,
    });
  };

  const handleFavorite = async (item: SniffedImage) => {
    const detail = await resolveDetail(item);
    if (!detail) return;
    try {
      await addFavorite({
        folder_id: 'default',
        title: detail.title || item.title || '极简壁纸',
        description: detail.category ? `分类：${detail.category}` : '',
        tags: ['极简壁纸', ...new Set(detail.tags || [])],
        preview_url: item.preview_url || detail.preview_url || detail.url,
        local_path: null,
        source_type: 'builtin.zzzmh',
        source_name: '极简壁纸',
        source_url: detail.url,
        source_page_url: detail.source_page_url,
      });
      toast.success('已添加到收藏', { timeout: 2500 });
    } catch (reason) {
      logError('Zzzmh wallpaper favorite failed', reason);
      toast.danger('收藏失败', {
        description: reason instanceof Error ? reason.message : '请稍后重试',
        timeout: 0,
      });
    }
  };

  const handleDownload = async (item: SniffedImage) => {
    const detail = await resolveDetail(item);
    if (!detail) return;
    void downloadWithProgress(detail.url, detail.filename || `zzzmh-${item.pid || 'wallpaper'}.webp`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">极简壁纸</h2>
            <p className="text-sm text-muted">按分类浏览或搜索中文壁纸，标准原图 1920×1200</p>
          </div>
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label="刷新极简壁纸"
            isDisabled={loading || loadingMore}
            onPress={() => void load(0, false)}
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex flex-1 flex-col gap-1">
            <Label className="text-xs text-muted-foreground">搜索壁纸</Label>
            <Input
              aria-label="搜索极简壁纸"
              placeholder="搜索 夜景、海边、猫、咖啡…"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submitSearch();
              }}
              fullWidth
            />
          </div>
          <Button onPress={submitSearch} isPending={loading && items.length === 0}>
            <Search size={16} /> 搜索
          </Button>
          {(query || queryInput) && (
            <Button variant="ghost" onPress={clearSearch}>
              <X size={16} /> 清除
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2" aria-label="极简壁纸分类">
          <Button
            size="sm"
            variant={!query && category === '' ? 'primary' : 'secondary'}
            onPress={() => selectCategory('')}
          >
            全部分类
          </Button>
          {CATEGORY_NAMES.map((name) => (
            <Button
              key={name}
              size="sm"
              variant={!query && category === name ? 'primary' : 'secondary'}
              onPress={() => selectCategory(name)}
            >
              {name}
            </Button>
          ))}
          {!query && category && (
            <>
              <Separator orientation="vertical" className="h-5" />
              <Button size="sm" variant={subcategory === '' ? 'primary' : 'ghost'} onPress={() => selectSubcategory('')}>
                全部
              </Button>
              {SUBTYPES[category].map((name) => (
                <Button
                  key={name}
                  size="sm"
                  variant={subcategory === name ? 'primary' : 'ghost'}
                  onPress={() => selectSubcategory(name)}
                >
                  {name}
                </Button>
              ))}
            </>
          )}
          <Select
            className="ml-auto w-32"
            aria-label="排序方式"
            value={sort}
            onChange={(value) => value && setSort(String(value))}
          >
            <Label className="sr-only">排序方式</Label>
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {SORTS.map((option) => (
                  <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
                    {option.label}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>

        {!loading && items.length > 0 && (
          <div className="text-xs text-muted">
            {query ? `“${query}” 共 ${total} 张` : `共 ${total} 张`}
            {category ? ` · ${category}${subcategory ? ` / ${subcategory}` : ''}` : ''}
          </div>
        )}
      </div>

      {loading && items.length === 0 ? (
        <ZzzmhGridSkeleton />
      ) : error && items.length === 0 ? (
        <Alert status="danger">
          <Alert.Content>
            <Alert.Title>无法加载极简壁纸</Alert.Title>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : items.length === 0 ? (
        <div className="py-12 text-center text-sm text-muted">当前条件下暂无壁纸</div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((item) => (
            <Card key={item.id} className="group gap-0 overflow-hidden p-0">
              <button
                type="button"
                className="relative aspect-[16/10] w-full overflow-hidden bg-surface-secondary text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                onClick={() => void handleView(item)}
                aria-label={`查看壁纸：${item.title || '极简壁纸'}`}
              >
                <ImageWithFallback
                  src={item.preview_url || item.url}
                  alt={item.title || '极简壁纸'}
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                {item.tags && item.tags.length > 0 && (
                  <Chip size="sm" variant="soft" className="absolute top-2 left-2">
                    {item.tags[0]}
                  </Chip>
                )}
                {pendingId === item.id && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                    <Spinner size="sm" />
                  </div>
                )}
              </button>
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <div className="line-clamp-1 text-sm font-medium">{item.title || '极简壁纸'}</div>
                  <div className="line-clamp-1 text-xs text-muted">{item.tags?.join(' · ') || '极简壁纸'}</div>
                </div>
                <div className="flex shrink-0 items-center">
                  <Tooltip delay={0}>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      aria-label="设为壁纸"
                      isDisabled={pendingId === item.id}
                      onPress={() => void handleSetWallpaper(item)}
                    >
                      <ImageIcon size={14} />
                    </Button>
                    <Tooltip.Content><p>设为壁纸</p></Tooltip.Content>
                  </Tooltip>
                  <Tooltip delay={0}>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      aria-label="收藏"
                      isDisabled={pendingId === item.id}
                      onPress={() => void handleFavorite(item)}
                    >
                      <Heart size={14} />
                    </Button>
                    <Tooltip.Content><p>收藏</p></Tooltip.Content>
                  </Tooltip>
                  <Tooltip delay={0}>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      aria-label="下载"
                      isDisabled={pendingId === item.id}
                      onPress={() => void handleDownload(item)}
                    >
                      <Download size={14} />
                    </Button>
                    <Tooltip.Content><p>下载</p></Tooltip.Content>
                  </Tooltip>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {items.length > 0 && hasMore && (
        <div className="flex justify-center pt-2">
          <Button
            variant="secondary"
            isPending={loadingMore}
            onPress={() => {
              if (nextOffset !== null) void load(nextOffset, true);
            }}
          >
            {loadingMore ? '正在加载' : '加载更多'}
          </Button>
        </div>
      )}

      <p className="border-t border-divider pt-4 text-center text-xs text-muted">
        数据来源于极简壁纸（bz.zzzmh.cn），图片版权归原作者及相关权利人所有。标准原图为 1920×1200（16:10）。
      </p>
    </div>
  );
}
