export type PixivRankMode =
  | 'day'
  | 'week'
  | 'month'
  | 'day_male'
  | 'day_female'
  | 'week_original'
  | 'week_rookie'
  | 'day_manga'
  | 'day_r18'
  | 'week_r18'
  | 'day_male_r18'
  | 'day_female_r18'
  | 'week_r18g';

export interface PixivRankModeMeta {
  id: PixivRankMode;
  label: string;
  title: string;
  description: string;
  r18: boolean;
}

export const PIXIV_RANK_MODES: readonly PixivRankModeMeta[] = [
  { id: 'day', label: '日榜', title: 'Pixiv 日榜', description: '每日热度最高的插画作品', r18: false },
  { id: 'week', label: '周榜', title: 'Pixiv 周榜', description: '本周最受欢迎的插画作品', r18: false },
  { id: 'month', label: '月榜', title: 'Pixiv 月榜', description: '本月最受欢迎的插画作品', r18: false },
  { id: 'day_male', label: '男性日榜', title: 'Pixiv 男性向日榜', description: '男性用户偏好的每日热门作品', r18: false },
  { id: 'day_female', label: '女性日榜', title: 'Pixiv 女性向日榜', description: '女性用户偏好的每日热门作品', r18: false },
  { id: 'week_original', label: '原创周榜', title: 'Pixiv 原创周榜', description: '本周原创插画的热门作品', r18: false },
  { id: 'week_rookie', label: '新人周榜', title: 'Pixiv 新人周榜', description: '本周新人画师的热门作品', r18: false },
  { id: 'day_manga', label: '漫画日榜', title: 'Pixiv 漫画日榜', description: '每日热门漫画作品', r18: false },
  { id: 'day_r18', label: 'R18 日榜', title: 'Pixiv R18 日榜', description: '每日成人向热门作品', r18: true },
  { id: 'week_r18', label: 'R18 周榜', title: 'Pixiv R18 周榜', description: '本周成人向热门作品', r18: true },
  { id: 'day_male_r18', label: 'R18 男性日榜', title: 'Pixiv R18 男性向日榜', description: '男性用户偏好的每日 R18 热门作品', r18: true },
  { id: 'day_female_r18', label: 'R18 女性日榜', title: 'Pixiv R18 女性向日榜', description: '女性用户偏好的每日 R18 热门作品', r18: true },
  { id: 'week_r18g', label: 'R18G 周榜', title: 'Pixiv R18G 周榜', description: '本周 R18G 级作品排行', r18: true },
];

const PIXIV_RANK_MODE_IDS = new Set<string>(PIXIV_RANK_MODES.map((mode) => mode.id));

export function isPixivRankMode(value: unknown): value is PixivRankMode {
  return typeof value === 'string' && PIXIV_RANK_MODE_IDS.has(value);
}

export function isPixivR18RankMode(mode: string): boolean {
  return mode.includes('r18');
}
