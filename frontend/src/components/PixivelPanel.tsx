import { useCallback, useEffect, useRef, useState } from 'react';
import type { DateValue } from '@internationalized/date';
import { parseDate, today } from '@internationalized/date';
import { useNavigate } from '@/lib/router';
import { Alert, Button, Calendar, Card, DateField, DatePicker, Label, Skeleton } from '@heroui/react';
import { ArrowRight, Bookmark, Eye, Lock, RefreshCw, Search } from 'lucide-react';
import { getSettings, queryPixivelRanking } from '@/api/backend';
import ImageWithFallback from '@/components/ImageWithFallback';
import { PIXIV_RANK_MODES, isPixivR18RankMode, isPixivRankMode } from '@/lib/pixivRankings';
import type { PixivRankMode } from '@/lib/pixivRankings';
import { logError } from '@/lib/log';
import type { PixivelWorkSummary } from '@/types';

function PixivelGridSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: 8 }).map((_, index) => (
        <Card key={index} className="gap-3 overflow-hidden p-0">
          <Skeleton className="aspect-[4/3] w-full rounded-none" />
          <div className="space-y-2 px-4 pb-4">
            <Skeleton className="h-5 w-4/5 rounded" />
            <Skeleton className="h-4 w-2/5 rounded" />
          </div>
        </Card>
      ))}
    </div>
  );
}

interface PanelCache {
  mode: PixivRankMode;
  works: PixivelWorkSummary[];
  page: number;
  hasMore: boolean;
  scrollY: number;
  updatedAt: number;
  rankingDate: string;
}

let _panelCache: PanelCache | null = null;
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

export default function PixivelPanel({ active }: { active: boolean }) {
  const navigate = useNavigate();
  const latestRankingDate = today('Asia/Tokyo').subtract({ days: 1 });
  const cachedPanel = _panelCache && Date.now() - _panelCache.updatedAt <= PANEL_CACHE_TTL_MS ? _panelCache : null;
  const cachedSafeMode = cachedPanel && isPixivRankMode(cachedPanel.mode) && !isPixivR18RankMode(cachedPanel.mode)
    ? cachedPanel.mode
    : null;
  const initialCacheRef = useRef(cachedSafeMode && cachedPanel?.mode === cachedSafeMode ? cachedPanel : null);
  const initialCache = initialCacheRef.current;
  const [mode, setMode] = useState<PixivRankMode>(cachedSafeMode ?? 'day');
  const [allowNsfw, setAllowNsfw] = useState<boolean | null>(null);
  const [works, setWorks] = useState<PixivelWorkSummary[]>(initialCache?.works ?? []);
  const [page, setPage] = useState(initialCache?.page ?? 1);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(initialCache?.hasMore ?? true);
  const [rankingDate, setRankingDate] = useState(() =>
    parseDate(initialCache?.rankingDate ?? latestRankingDate.toString())
  );
  const [error, setError] = useState('');

  const skipReloadRef = useRef(Boolean(initialCache && initialCache.works.length > 0));
  const updatedAtRef = useRef(initialCache?.updatedAt ?? 0);
  const requestControllerRef = useRef<AbortController | null>(null);
  const stateRef = useRef({ mode, works, page, hasMore, rankingDate: rankingDate.toString() });
  stateRef.current = { mode, works, page, hasMore, rankingDate: rankingDate.toString() };

  const loadPage = useCallback(async (nextPage: number, refresh = false) => {
    requestControllerRef.current?.abort();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    if (nextPage === 1) setLoading(true);
    else setLoadingMore(true);
    setError('');
    try {
      const pageSize = 30;
      const items = await queryPixivelRanking(
        mode,
        nextPage,
        pageSize,
        refresh,
        rankingDate.toString(),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setWorks((current) => (nextPage === 1 ? items : [...current, ...items]));
      if (nextPage === 1) updatedAtRef.current = Date.now();
      setPage(nextPage);
      setHasMore(items.length >= pageSize);
    } catch (reason) {
      if (controller.signal.aborted) return;
      logError('Pixivel ranking load failed', reason);
      setError(reason instanceof Error ? reason.message : 'Pixiv 排行榜加载失败');
      if (nextPage === 1) setWorks([]);
    } finally {
      if (requestControllerRef.current === controller) {
        requestControllerRef.current = null;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [mode, rankingDate]);

  useEffect(() => {
    if (!active) {
      requestControllerRef.current?.abort();
      requestControllerRef.current = null;
      setLoading(false);
      setLoadingMore(false);
      return;
    }
    if (skipReloadRef.current) {
      skipReloadRef.current = false;
      const cachedY = initialCache?.scrollY ?? 0;
      requestAnimationFrame(() => setScrollTop(cachedY));
      return;
    }
    setWorks([]);
    setPage(1);
    setHasMore(true);
    loadPage(1);
  }, [active, loadPage]);

  useEffect(() => {
    return () => {
      requestControllerRef.current?.abort();
      _panelCache = { ...stateRef.current, scrollY: getScrollTop(), updatedAt: updatedAtRef.current };
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    getSettings()
      .then((settings) => {
        if (!cancelled) setAllowNsfw(Boolean(settings.wallpaper?.allow_NSFW));
      })
      .catch(() => {
        if (!cancelled) setAllowNsfw(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  useEffect(() => {
    if (allowNsfw !== false || !isPixivR18RankMode(mode)) return;
    requestControllerRef.current?.abort();
    setMode('day');
    setWorks([]);
    setPage(1);
    setHasMore(true);
    updatedAtRef.current = 0;
  }, [allowNsfw, mode]);

  const changeMode = (nextMode: PixivRankMode) => {
    if (isPixivR18RankMode(nextMode) && allowNsfw !== true) return;
    requestControllerRef.current?.abort();
    if (nextMode === mode) {
      void loadPage(1, true);
      return;
    }
    setMode(nextMode);
    setWorks([]);
    setPage(1);
    setHasMore(true);
    updatedAtRef.current = 0;
  };

  const changeRankingDate = (value: DateValue | null) => {
    if (!value || (isPixivR18RankMode(mode) && allowNsfw !== true)) return;
    requestControllerRef.current?.abort();
    setRankingDate(parseDate(value.toString()));
    setWorks([]);
    setPage(1);
    setHasMore(true);
    updatedAtRef.current = 0;
  };

  const modeMeta = PIXIV_RANK_MODES.find((item) => item.id === mode) ?? PIXIV_RANK_MODES[0];
  const standardModes = PIXIV_RANK_MODES.filter((item) => !item.r18);
  const r18Modes = PIXIV_RANK_MODES.filter((item) => item.r18);
  const canViewR18 = allowNsfw === true;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{modeMeta.title}</h2>
            <p className="text-sm text-muted">
              {modeMeta.description}{mode.startsWith('day') ? ' · 暂不支持当日榜单查看' : ''}
            </p>
          </div>
          <div className="flex w-full flex-wrap items-center justify-end gap-1 sm:w-auto">
            <DatePicker
              className="w-[154px] shrink-0"
              maxValue={latestRankingDate}
              name="pixiv-ranking-date"
              value={rankingDate}
              onChange={changeRankingDate}
            >
              <Label className="sr-only">榜单日期</Label>
              <DateField.Group fullWidth variant="secondary">
                <DateField.Input>{(segment) => <DateField.Segment segment={segment} />}</DateField.Input>
                <DateField.Suffix>
                  <DatePicker.Trigger aria-label="选择 Pixiv 榜单日期">
                    <DatePicker.TriggerIndicator />
                  </DatePicker.Trigger>
                </DateField.Suffix>
              </DateField.Group>
              <DatePicker.Popover
                className="w-[292px] max-w-[calc(100vw-32px)] p-2"
                placement="bottom end"
              >
                <Calendar aria-label="Pixiv 榜单日期" maxValue={latestRankingDate}>
                  <Calendar.Header>
                    <Calendar.YearPickerTrigger>
                      <Calendar.YearPickerTriggerHeading />
                      <Calendar.YearPickerTriggerIndicator />
                    </Calendar.YearPickerTrigger>
                    <Calendar.NavButton slot="previous" />
                    <Calendar.NavButton slot="next" />
                  </Calendar.Header>
                  <Calendar.Grid>
                    <Calendar.GridHeader>
                      {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
                    </Calendar.GridHeader>
                    <Calendar.GridBody>{(date) => <Calendar.Cell date={date} />}</Calendar.GridBody>
                  </Calendar.Grid>
                  <Calendar.YearPickerGrid>
                    <Calendar.YearPickerGridBody>
                      {({ year }) => <Calendar.YearPickerCell year={year} />}
                    </Calendar.YearPickerGridBody>
                  </Calendar.YearPickerGrid>
                </Calendar>
              </DatePicker.Popover>
            </DatePicker>
            <Button size="sm" variant="secondary" onPress={() => navigate('/search?source=pixiv&api=1')}>
              <Search size={15} /> 前往搜索
            </Button>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="刷新 Pixiv 排行榜"
              isDisabled={loading || loadingMore}
              onPress={() => loadPage(1, true)}
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </Button>
          </div>
        </div>

        <div className="space-y-2" role="group" aria-label="Pixiv 榜单类型">
          <div className="flex flex-wrap gap-2">
            {standardModes.map((m) => (
              <Button
                key={m.id}
                size="sm"
                variant={mode === m.id ? 'primary' : 'secondary'}
                onPress={() => changeMode(m.id)}
              >
                {m.label}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 text-xs font-medium text-muted"><Lock size={12} />R18 榜单</span>
            {r18Modes.map((m) => (
              <Button
                key={m.id}
                size="sm"
                variant={mode === m.id ? 'primary' : 'secondary'}
                isDisabled={!canViewR18}
                onPress={() => changeMode(m.id)}
              >
                {m.label}
              </Button>
            ))}
            {allowNsfw === false && (
              <>
                <span className="text-xs text-muted">需在设置 → 内容中开启“显示 NSFW 内容”</span>
                <Button size="sm" variant="ghost" onPress={() => navigate('/settings/content')}>去设置</Button>
              </>
            )}
          </div>
        </div>
      </div>

      {loading && works.length === 0 ? (
        <PixivelGridSkeleton />
      ) : error && works.length === 0 ? (
        <Alert status="danger">
          <Alert.Content>
            <Alert.Title>无法加载 Pixiv 排行榜</Alert.Title>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : works.length === 0 ? (
        <div className="py-12 text-center text-sm text-muted">当前榜单暂无作品</div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {works.map((work) => (
            <Card key={`${mode}-${work.id}`} className="gap-0 overflow-hidden p-0">
              <button
                type="button"
                className="group relative aspect-[4/3] w-full overflow-hidden bg-surface-secondary text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                onClick={() => navigate(`/resource/pixivel/${work.id}`)}
                aria-label={`查看作品：${work.title}`}
              >
                <ImageWithFallback
                  src={work.preview_url}
                  alt={work.title}
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                {work.page_count > 1 && (
                  <span className="absolute right-2 top-2 flex items-center gap-1 rounded-md bg-black/60 px-2 py-1 text-xs text-white backdrop-blur-sm">
                    <Bookmark size={12} /> {work.page_count}P
                  </span>
                )}
              </button>
              <Card.Header className="gap-2 p-4 pb-2">
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <Card.Title className="line-clamp-2 min-w-0 text-sm leading-5">{work.title}</Card.Title>
                </div>
              </Card.Header>
              <Card.Footer className="mt-auto flex items-center justify-between gap-2 px-4 pb-4 pt-1">
                <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
                  <span className="truncate">{work.author || 'Pixiv'}</span>
                  {work.total_bookmarks !== null && (
                    <span className="flex items-center gap-1">
                      <Bookmark size={12} /> {work.total_bookmarks}
                    </span>
                  )}
                  {work.total_view !== null && (
                    <span className="flex items-center gap-1">
                      <Eye size={12} /> {work.total_view}
                    </span>
                  )}
                </div>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  aria-label={`进入 ${work.title} 详情`}
                  onPress={() => navigate(`/resource/pixivel/${work.id}`)}
                >
                  <ArrowRight size={15} />
                </Button>
              </Card.Footer>
            </Card>
            ))}
          </div>
        </div>
      )}

      {works.length > 0 && hasMore && (
        <div className="flex justify-center pt-2">
          <Button variant="secondary" isPending={loadingMore} onPress={() => loadPage(page + 1)}>
            {loadingMore ? '正在加载' : '加载更多'}
          </Button>
        </div>
      )}

      <p className="border-t border-divider pt-4 text-center text-xs text-muted">
        数据来源于 Pixiv（通过 HibiAPI 镜像），作品版权归原作者及相关权利人所有。
      </p>
    </div>
  );
}
