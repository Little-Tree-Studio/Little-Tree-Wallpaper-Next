export interface WallpaperInfo {
  path: string;
  filename: string;
  /** Scaled preview served by the backend; absent for unservable paths. */
  preview_url?: string;
  /** Image pixel size; 0 when the file cannot be read. */
  width?: number;
  height?: number;
  /** File size in bytes; 0 when unavailable. */
  size_bytes?: number;
}

export interface BingWallpaper {
  url: string;
  /** Small thumbnail URL (roughly 320x180); falls back to ``url``. */
  preview_url?: string;
  title: string;
  copyright: string;
  startdate: string;
}

export interface SpotlightImage {
  url: string;
  title: string;
  copyright: string;
}

export interface CnuWorkSummary {
  id: string;
  title: string;
  description: string;
  preview_url: string;
  author: string;
  author_id: string;
  category: string;
  category_id: string;
  selected_date: string;
  work_type: string;
  section: 'selected' | 'inspiration' | 'discovery';
  order: 'selected' | 'hot' | 'recommend' | 'recent';
  detail_url: string;
}

export interface CnuWallpaperMetadata {
  work_id: string;
  detail_url: string;
  click_url: string;
  referer: string;
  author: string;
  author_url: string;
  published_at: string;
  category: string;
  category_id: string;
  selected_date: string;
  image_index: number;
  image_count: number;
  image_description: string;
  image_text: string;
  image_path: string;
}

export interface PixivelWorkSummary {
  id: string;
  title: string;
  author: string;
  author_id: string;
  preview_url: string;
  mode: string;
  mode_label: string;
  page_count: number;
  width: number | null;
  height: number | null;
  total_view: number | null;
  total_bookmarks: number | null;
  create_date: string;
  ranking_date: string;
  tags: string[];
  detail_url: string;
  source_id: string;
  source_name: string;
}

export interface PixivelWallpaperMetadata {
  work_id: string;
  detail_url: string;
  click_url: string;
  referer: string;
  author: string;
  author_id: string;
  author_url: string;
  tags: string[];
  page_count: number;
  page_index: number;
  create_date: string;
  total_view: number | null;
  total_bookmarks: number | null;
}

export interface TimelineTopicSummary {
  id: string;
  title: string;
  description: string;
  preview_url: string;
  width: number | null;
  height: number | null;
  category_type: string;
  category_subject: string;
  detail_url: string;
}

export interface TimelineWallpaperMetadata {
  raw_id: string;
  no: number | null;
  topics: string[];
  released_at: string;
  copyright: string;
  provider: string;
  provider_id: string;
  source_page_url: string;
  gallery_url: string;
  score: number | null;
  rank: number | null;
  tone: string | null;
  tags: string[];
  original_image_url?: string;
  original_preview_url?: string;
}

export interface WallpaperItem {
  id: string;
  source_id: string;
  source_name: string;
  title: string;
  image_url: string;
  preview_url: string | null;
  width: number | null;
  height: number | null;
  description: string;
  metadata: CnuWallpaperMetadata | PixivelWallpaperMetadata | TimelineWallpaperMetadata | Record<string, unknown>;
}

export interface TimelineWallpaperPage {
  items: WallpaperItem[];
  next_cursor: number | null;
  has_more: boolean;
  seed: number;
}

export interface Hitokoto {
  hitokoto: string;
  from: string;
  from_who: string | null;
}

export interface CustomSentence {
  content: string;
  from: string;
  from_who: string | null;
}

export type HomePageSource = 'hitokoto' | 'zhaoyu' | 'custom';

export interface HomePageSettings {
  source: HomePageSource;
  show_author: boolean;
  show_source: boolean;
  wallpaper_refresh_seconds: number;
  /** Ordered home page cards; order controls display order on the Home page. */
  cards?: { id: string; visible: boolean }[];
  hitokoto: { region: 'domestic' | 'international'; categories: string[] };
  zhaoyu?: { catalog: string; theme: string; author: string };
  custom: { items: CustomSentence[] };
}

export interface FavoriteItem {
  id: string;
  folder_id: string;
  title: string;
  description: string;
  tags: string[];
  smart_tags?: string[];
  preview_url: string;
  local_path: string | null;
  source_type: string;
  source_name?: string;
  source_url: string;
  source_page_url?: string;
  created_at: string;
}

export interface FavoriteFolder {
  id: string;
  name: string;
  description: string;
  order: number;
}

export interface FavoritesData {
  folders: FavoriteFolder[];
  items: FavoriteItem[];
  all_tags: string[];
  system_tags?: string[];
  smart_tags?: string[];
}

export interface SniffedImage {
  id: string;
  url: string;
  preview_url?: string;
  filename: string;
  content_type: string;
  title?: string;
  author?: string;
  author_id?: string;
  pixiv_id?: string;
  width?: number;
  height?: number;
  tags?: string[];
  source_url?: string;
  source_page_url?: string;
  referer?: string;
  pid?: string;
  category?: string;
}

export interface ZzzmhWallpaperPage {
  items: SniffedImage[];
  total: number;
  next: number | null;
  has_more: boolean;
}

export type AnnouncementSource = 'repository' | 'plugin';
export type AnnouncementPriority = 'low' | 'normal' | 'high';

export interface AnnouncementItem {
  id: string;
  title: string;
  content_markdown: string;
  publish_date: string;
  expiry_date: string;
  priority: AnnouncementPriority;
  action_url: string | null;
  action_text: string | null;
  channel: string[];
  source: AnnouncementSource;
  plugin_id: string | null;
  plugin_name: string | null;
  dismissed?: boolean;
  dismissed_until?: string | null;
}

export interface AnnouncementListResult {
  state: string;
  status: string;
  error: string | null;
  warnings?: string[];
  language?: string;
  channels?: string[];
  checked_at?: string;
  dismissed_count?: number;
  announcements: AnnouncementItem[];
}

export interface AnnouncementDismissResult {
  state: string;
  status: string;
  error: string | null;
  announcement_id?: string | null;
  until?: string | null;
}

export interface StoreResource {
  id: string;
  type: 'plugin' | 'theme' | 'wallpaper_source';
  name: string;
  version: string;
  summary: string;
  description_md: string;
  protocol_version?: number;
  icon_url?: string | null;
  author?: {
    name: string;
    email?: string | null;
    url?: string | null;
    links?: Record<string, string>;
  } | null;
  tags: string[];
  download_url?: string | null;
  download_path?: string | null;
  assets?: Array<{ name?: string; url?: string | null; sha256?: string | null; size_bytes?: number | null }>;
  homepage_url?: string | null;
  repository_url?: string | null;
  changelog_url?: string | null;
  license?: string | null;
  plugin?: Record<string, unknown>;
  theme?: Record<string, unknown>;
}

export interface AppSettings {
  onboarding: {
    completed: boolean;
    agreement_version: string;
  };
  ui: {
    language: string;
    theme: 'system' | 'light' | 'dark';
    theme_profile: string;
    hide_on_close: boolean;
    minimize_to_tray: boolean;
    release_webview_on_close: boolean;
    sidebar: {
      hidden: string[];
    };
  };
  wallpaper: {
    auto_change: {
      enabled: boolean;
      mode: 'off' | 'interval' | 'schedule' | 'slideshow';
      interval: { value: number; unit: string };
    };
    allow_NSFW: boolean;
    bing?: { market: string };
    spotlight?: { market: string };
    history_save_copy: boolean;
    history: {
      max_items: number;
      preview_items: number;
      record_mode: 'auto' | 'manual';
      auto_record_interval_seconds: number;
      record_dynamic_snapshot: boolean;
    };
    sources: { merge_display: boolean };
    pixiv?: { include_artwork_tags_in_favorites: boolean; image_proxy?: string };
    dynamic: {
      static_snapshot: { enabled: boolean };
      performance: DynamicWallpaperPerformanceSettings;
    };
  };
  updates: {
    auto_check: boolean;
    channel: string;
    mirror?: string;
  };
  classifier: {
    auto_tag_favorites: boolean;
    directory?: string;
  };
  home_page: HomePageSettings;
  startup: {
    auto_start: boolean;
    hide_on_launch: boolean;
    page: string;
  };
  sniff: {
    user_agent: string;
    referer: string;
    use_source_as_referer: boolean;
    timeout_seconds: number;
    max_results: number;
  };
  store: {
    use_custom_source: boolean;
    custom_source_url: string;
  };
  storage: {
    download_directory: string;
    favorites_directory: string;
    auto_clear_cache: { enabled: boolean; max_mb: number };
    auto_clear_logs: { enabled: boolean; max_files: number };
    auto_compress: { enabled: boolean; format: string; quality: number };
  };
  download: {
    timeout_seconds: number;
    concurrent_tasks: number;
  };
  create: {
    show_grid: boolean;
    snap_to_guides: boolean;
    export_format: 'png' | 'jpeg';
    jpeg_quality: number;
  };
  generate: {
    providers: ImageProviderConfig[];
    active_provider_id: string;
    default_size: string;
    default_n: number;
    default_response_format: 'url' | 'b64_json';
    default_quality: string;
    remember_prompts: boolean;
    prompt_history_limit: number;
    history_max_items: number;
  };
  im?: {
    mirror_preference?: string;
    show_disclaimer?: boolean;
    auto_health_check?: boolean;
  };
}

export type DynamicWallpaperPerformanceAction = 'keep_running' | 'mute' | 'pause' | 'stop';

export interface DynamicWallpaperPerformanceSettings {
  other_application_focused: DynamicWallpaperPerformanceAction;
  other_application_maximized: DynamicWallpaperPerformanceAction;
  other_application_fullscreen: DynamicWallpaperPerformanceAction;
  other_application_audio: DynamicWallpaperPerformanceAction;
  on_battery: DynamicWallpaperPerformanceAction;
}

export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  registered: boolean;
  command_matches: boolean;
  preference_enabled: boolean;
  platform: string;
  mechanism: string;
  reason: string;
}

export type StorageAction = 'none' | 'safe' | 'confirm' | 'risk';

export interface StorageCategory {
  id: string;
  title: string;
  description: string;
  path: string;
  disk: string;
  disk_bytes: Record<string, number>;
  additional_paths: string[];
  size_bytes: number;
  file_count: number;
  reclaimable_bytes: number;
  action: StorageAction;
  optimize_supported: boolean;
}

export interface StorageDisk {
  id: string;
  path: string;
  kind: 'disk' | 'mount';
  total_bytes: number;
  free_bytes: number;
  used_bytes: number;
  reserved_bytes: number;
  other_used_bytes: number;
  app_bytes: number;
  is_system: boolean;
  item_ids: string[];
}

export interface StorageCompressionFormat {
  id: string;
  title: string;
  extension: string;
  available: boolean;
}

export interface StorageOverview {
  download_directory: string;
  default_download_directory: string;
  default_favorites_directory: string;
  total_bytes: number;
  reclaimable_bytes: number;
  items: StorageCategory[];
  disks: StorageDisk[];
  compression: StorageCompressionFormat[];
}

export interface ImageProviderModel {
  id: string;
  name: string;
}

export interface ImageProviderConfig {
  id: string;
  name: string;
  format: 'openai-compatible' | 'pollinations' | 'little-tree-ai';
  endpoint: string;
  apiKey: string;
  model: string;
  modelName?: string;
  models?: ImageProviderModel[];
  customHeaders?: Record<string, string>;
}

export type NavId = 'home' | 'resource' | 'generate' | 'sniff' | 'favorite' | 'store';

export interface IntelligentMarketParameter {
  key: string;
  name?: string | null;
  type: string;
  required?: boolean;
  friendly_name?: string;
  default_value?: unknown;
  options?: unknown[] | null;
  friendly_options?: string[];
  min_value?: number | null;
  max_value?: number | null;
  split_str?: string | null;
  enabled?: boolean;
}

export interface IntelligentMarketSource {
  id: string;
  category: string;
  file_path: string;
  friendly_name: string;
  intro?: string;
  icon?: string | null;
  link: string;
  method: string;
  api_core_version: string;
  parameters: IntelligentMarketParameter[];
  raw_url?: string;
  html_url?: string;
  health_status?: 'healthy' | 'unknown' | 'unhealthy' | string;
  health_message?: string | null;
  health_checked_at?: string | null;
  health_status_code?: number | null;
  health_probe_url?: string | null;
}

export interface IntelligentMarketHealthUpdate {
  id: string;
  health_status?: 'healthy' | 'unknown' | 'unhealthy' | string;
  health_message?: string | null;
  health_checked_at?: string | null;
  health_status_code?: number | null;
  health_probe_url?: string | null;
}

export type PluginState = 'enabled' | 'disabled' | 'error';
export type PluginStatus = 'started' | 'installed' | 'disabled' | 'error';
export type PluginPermission =
  | 'ui.announcements'
  | 'ui.buttons'
  | 'ui.global_style'
  | 'ui.home_cards'
  | 'ui.navigation'
  | 'ui.overlay'
  | 'ui.pages'
  | 'ui.resource_pages'
  | 'ui.theme'
  | 'ui.widgets';

export interface PluginHeadingBlock {
  type: 'heading';
  text: string;
  level?: 1 | 2 | 3 | 4 | 5 | 6;
  className?: string;
}

export interface PluginTextBlock {
  type: 'text';
  text: string;
  className?: string;
}

export interface PluginImageBlock {
  type: 'image';
  src: string;
  alt?: string;
  className?: string;
}

export interface PluginCardBlock {
  type: 'card';
  title?: string;
  blocks: PluginBlock[];
  className?: string;
}

export type PluginButtonVariant =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'ghost'
  | 'outline'
  | 'danger'
  | 'danger-soft';

export type PluginButtonSize = 'sm' | 'md' | 'lg';

export interface PluginButtonBlock {
  type: 'button';
  label: string;
  action: string;
  payload?: unknown;
  variant?: PluginButtonVariant;
  size?: PluginButtonSize;
  fullWidth?: boolean;
  className?: string;
}

export interface PluginDividerBlock {
  type: 'divider';
  className?: string;
}

export interface PluginMetricBlock {
  type: 'metric';
  label?: string;
  value: string;
  unit?: string;
  size?: 'sm' | 'md' | 'lg';
  align?: 'left' | 'center' | 'right';
  className?: string;
}

export interface PluginProgressBlock {
  type: 'progress';
  label?: string;
  value: number | string;
  unit?: string;
  className?: string;
}

export interface PluginTimeBlock {
  type: 'time';
  label?: string;
  format?: 'time' | 'date' | 'datetime';
  use24Hour?: boolean;
  className?: string;
}

export interface PluginBadgeBlock {
  type: 'badge';
  text: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  className?: string;
}

export interface PluginRowsBlock {
  type: 'rows';
  items: { label: string; value: string; emphasis?: boolean }[];
  className?: string;
}

export interface PluginColumnsBlock {
  type: 'columns';
  blocks: PluginBlock[];
  className?: string;
}

export interface PluginAlertBlock {
  type: 'alert';
  text: string;
  title?: string;
  tone?: 'info' | 'success' | 'warning' | 'danger';
  className?: string;
}

export interface PluginTableColumn {
  key: string;
  label: string;
  align?: 'left' | 'center' | 'right';
}

export type PluginTableCell = string | number | boolean | null;

export interface PluginTableBlock {
  type: 'table';
  caption?: string;
  columns: PluginTableColumn[];
  rows: Record<string, PluginTableCell>[];
  className?: string;
}

export interface PluginFormBlock {
  type: 'form';
  action: string;
  fields: PluginFormFieldDescriptor[];
  title?: string;
  description?: string;
  submitLabel?: string;
  successMessage?: string;
  payload?: Record<string, unknown>;
  resetOnSuccess?: boolean;
  className?: string;
}

export type PluginBlock =
  | PluginHeadingBlock
  | PluginTextBlock
  | PluginImageBlock
  | PluginCardBlock
  | PluginButtonBlock
  | PluginDividerBlock
  | PluginMetricBlock
  | PluginProgressBlock
  | PluginTimeBlock
  | PluginBadgeBlock
  | PluginRowsBlock
  | PluginColumnsBlock
  | PluginAlertBlock
  | PluginTableBlock
  | PluginFormBlock;

export type PluginWidgetSettingType = 'text' | 'textarea' | 'number' | 'switch' | 'select' | 'slider' | 'color' | 'date';

export interface PluginWidgetSettingDescriptor {
  key: string;
  label: string;
  type: PluginWidgetSettingType;
  default?: string | number | boolean;
  placeholder?: string;
  help?: string;
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  options?: { value: string; label: string }[];
}

export interface PluginFormFieldDescriptor extends PluginWidgetSettingDescriptor {
  required?: boolean;
}

export interface PluginWidgetRefresh {
  action: string;
  interval_seconds: number;
  payload?: unknown;
}

export interface PluginPageContribution {
  id: string;
  label: string;
  route: string;
  blocks: PluginBlock[];
  className?: string;
}

export interface PluginNavigationContribution {
  id: string;
  label: string;
  route?: string;
  page?: string;
  location?: 'sidebar' | string;
}

export interface PluginButtonContribution {
  id: string;
  label: string;
  action: string;
  payload?: unknown;
  location?: 'global' | string;
}

export type PluginOverlayPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface PluginOverlayContribution {
  id: string;
  label: string;
  blocks: PluginBlock[];
  position?: PluginOverlayPosition;
  fixed?: boolean;
  className?: string;
}

/** A card the plugin contributes to the home page, rendered with the shared
 *  home card background layer and manageable from Settings → 主页. */
export interface PluginHomeCardContribution {
  id: string;
  label: string;
  description?: string;
  blocks: PluginBlock[];
  className?: string;
}

export interface PluginStyleContribution {
  id: string;
  scope: 'plugin' | 'global';
  css: string;
}

export interface PluginThemeContribution {
  id: string;
  label: string;
  variables: Record<string, string | number>;
}

export interface PluginWidgetContribution {
  id: string;
  label: string;
  description?: string;
  default_size: { width: number; height: number };
  blocks: PluginBlock[];
  settings?: PluginWidgetSettingDescriptor[];
  refresh?: PluginWidgetRefresh | null;
  className?: string;
}

export interface PluginAnnouncementProviderContribution {
  id: string;
  label: string;
  action: string;
}

export interface PluginContributionMap {
  announcements?: PluginAnnouncementProviderContribution[];
  pages?: PluginPageContribution[];
  navigation?: PluginNavigationContribution[];
  resource_pages?: PluginPageContribution[];
  buttons?: PluginButtonContribution[];
  overlays?: PluginOverlayContribution[];
  home_cards?: PluginHomeCardContribution[];
  styles?: PluginStyleContribution[];
  theme?: PluginThemeContribution[];
  widgets?: PluginWidgetContribution[];
}

export type PluginLocalDataLocation = 'settings' | 'plugin_data' | 'cache' | 'install_directory' | 'other';

export interface PluginAuthorMetadata {
  name: string;
  url?: string;
  email?: string;
}

export interface PluginLinksMetadata {
  homepage?: string;
  repository?: string;
  issues?: string;
}

export interface PluginLocalDataDeclaration {
  name: string;
  purpose: string;
  location: PluginLocalDataLocation;
}

export interface PluginNetworkDestination {
  destination: string;
  purpose: string;
}

export interface PluginThirdPartyDeclaration {
  name: string;
  url?: string;
  purpose: string;
}

export interface PluginPrivacyDeclaration {
  declared: boolean;
  summary: string;
  collects_personal_data: boolean | null;
  collects_usage_data: boolean | null;
  shares_data_with_third_parties: boolean | null;
  network_access: boolean | null;
  local_data: PluginLocalDataDeclaration[];
  network_destinations: PluginNetworkDestination[];
  third_parties: PluginThirdPartyDeclaration[];
  policy_url?: string;
  last_updated?: string;
}

export interface PluginMetadata {
  name: string;
  summary: string;
  description: string;
  author: PluginAuthorMetadata;
  license: string;
  links: PluginLinksMetadata;
  tags: string[];
  icon?: string;
  screenshots: string[];
  release_notes: string;
  privacy: PluginPrivacyDeclaration;
}

export interface PluginManifest {
  schema_version: 2;
  id: string;
  version: string;
  entrypoint: string;
  metadata: PluginMetadata;
  permissions: PluginPermission[];
  contributes: PluginContributionMap;
}

export interface Plugin {
  id: string;
  enabled: boolean;
  state: PluginState;
  status: PluginStatus;
  error: string | null;
  manifest: PluginManifest | null;
  contributions: PluginContributionMap;
  package_hash: string | null;
  source: string | null;
  installed_at?: string | null;
  updated_at?: string | null;
  installed_size_bytes?: number;
  last_error_at?: string | null;
  actions?: string[];
}

export interface PluginSummary {
  total: number;
  enabled: number;
  started: number;
  disabled: number;
  errors: number;
}

export interface PluginListResult {
  state: string;
  status: string;
  error: string | null;
  summary?: PluginSummary;
  plugins: Plugin[];
}

export type PluginInstallChange = 'installed' | 'updated' | 'reinstalled' | 'downgraded';

export interface PluginPermissionChanges {
  added: PluginPermission[];
  removed: PluginPermission[];
}

export interface PluginOperationResult {
  id?: string | null;
  enabled?: boolean;
  state: string;
  status: string;
  error: string | null;
  manifest: PluginManifest | null;
  contributions: PluginContributionMap;
  package_hash: string | null;
  source: string | null;
  result?: unknown;
  installed_at?: string | null;
  updated_at?: string | null;
  installed_size_bytes?: number;
  actions?: string[];
  change?: PluginInstallChange | null;
  previous_version?: string | null;
  permission_changes?: PluginPermissionChanges;
}

export interface PluginUpdateInfo {
  plugin_id: string;
  current_version: string;
  version: string;
  name: string;
  summary: string;
  resource: StoreResource;
}

export interface PluginUpdateCheckResult {
  state: string;
  status: string;
  error: string | null;
  checked_at: string;
  updates: PluginUpdateInfo[];
}

export interface PluginLogEntry {
  timestamp: string;
  level: string;
  message: string;
}

export interface PluginLogsResult {
  state: string;
  status: string;
  error: string | null;
  plugin_id: string | null;
  logs: PluginLogEntry[];
}

export interface PluginErrorReport {
  timestamp: string;
  phase: string;
  exception_type: string;
  message: string;
  traceback: string;
  context: Record<string, string>;
}

export interface PluginStorageStats {
  bytes: number;
  files: number;
  truncated: boolean;
}

export interface PluginStorageBreakdown {
  data: PluginStorageStats;
  config: PluginStorageStats;
  cache: PluginStorageStats;
}

export interface PluginDebugSnapshot {
  state: string;
  status: string;
  error: string | null;
  plugin_id: string | null;
  plugin: Plugin | null;
  settings: Record<string, unknown> | null;
  settings_error: string | null;
  storage: Partial<PluginStorageBreakdown>;
  log_count: number;
  error_reports: PluginErrorReport[];
}

export interface PluginContributionMetadata {
  id: string;
  name: string;
  version: string;
  author: string;
}

export type BoundPluginContribution<T> = T & {
  pluginId: string;
  packageHash: string | null;
  plugin: PluginContributionMetadata;
};

export interface BoundPluginContributions {
  announcements: BoundPluginContribution<PluginAnnouncementProviderContribution>[];
  pages: BoundPluginContribution<PluginPageContribution>[];
  navigation: BoundPluginContribution<PluginNavigationContribution>[];
  resource_pages: BoundPluginContribution<PluginPageContribution>[];
  buttons: BoundPluginContribution<PluginButtonContribution>[];
  overlays: BoundPluginContribution<PluginOverlayContribution>[];
  home_cards: BoundPluginContribution<PluginHomeCardContribution>[];
  styles: BoundPluginContribution<PluginStyleContribution>[];
  theme: BoundPluginContribution<PluginThemeContribution>[];
  widgets: BoundPluginContribution<PluginWidgetContribution>[];
}
