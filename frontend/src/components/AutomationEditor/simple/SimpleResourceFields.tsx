import { Description, Switch } from '@heroui/react';
import { PIXIV_RANK_MODES, isPixivR18RankMode } from '@/lib/pixivRankings';
import { DEFAULT_WALLPAPER_MARKET, WALLPAPER_MARKETS } from '@/lib/wallpaperMarkets';
import type { AutomationResourceCatalogView, SimpleAutomationSettings, SimpleResourceId, SimpleResourceOptions } from '../types';
import { updateSimpleResourceOptions } from '../types';
import { SimpleNumberField, SimpleSelectField, SimpleSelectionFields, SimpleTextField } from './SimpleControls';

const MARKET_OPTIONS = WALLPAPER_MARKETS.map((market) => ({ id: market.id, label: market.label }));

interface ParameterField {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'boolean' | 'select';
  value: unknown;
  required?: boolean;
  placeholder?: string;
  description?: string;
  options?: Array<{ id: string; label: string }>;
}

function ParameterControl({ field, onChange }: { field: ParameterField; onChange: (value: unknown) => void }) {
  const label = `${field.label}${field.required ? ' *' : ''}`;
  if (field.kind === 'boolean') {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-3 rounded-lg bg-background px-3 py-2">
          <span className="text-sm font-medium">{label}</span>
          <Switch isSelected={Boolean(field.value)} onChange={(selected) => onChange(selected)}>
            <Switch.Control><Switch.Thumb /></Switch.Control>
          </Switch>
        </div>
        {field.description && <Description>{field.description}</Description>}
      </div>
    );
  }
  if (field.kind === 'select') {
    return (
      <SimpleSelectField
        label={label}
        value={field.value === undefined || field.value === null ? '' : String(field.value)}
        options={field.options || []}
        placeholder={field.placeholder}
        description={field.description}
        onChange={onChange}
      />
    );
  }
  if (field.kind === 'number') {
    return (
      <SimpleTextField
        label={label}
        type="number"
        value={field.value === undefined || field.value === null ? '' : String(field.value)}
        placeholder={field.placeholder}
        description={field.description}
        onChange={(next) => {
          if (next.trim() === '') { onChange(''); return; }
          const parsed = Number(next);
          onChange(Number.isFinite(parsed) ? parsed : next);
        }}
      />
    );
  }
  return (
    <SimpleTextField
      label={label}
      value={field.value === undefined || field.value === null ? '' : String(field.value)}
      placeholder={field.placeholder}
      description={field.description}
      onChange={onChange}
    />
  );
}

export default function SimpleResourceFields({
  settings,
  catalog,
  onChange,
}: {
  settings: SimpleAutomationSettings;
  catalog: AutomationResourceCatalogView | null;
  onChange: (patch: Partial<SimpleAutomationSettings>) => void;
}) {
  function update<K extends SimpleResourceId>(resource: K, patch: Partial<SimpleResourceOptions[K]>) {
    onChange({ resourceOptions: updateSimpleResourceOptions(settings, resource, patch) });
  }

  const options = settings.resourceOptions;

  if (settings.resource === 'bing') {
    const value = options.bing;
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SimpleSelectField
            label="壁纸范围"
            value={value.category}
            onChange={(category) => update('bing', { category: category as SimpleResourceOptions['bing']['category'] })}
            options={[{ id: 'daily', label: '每日壁纸' }, { id: 'recent', label: '近期壁纸' }]}
          />
          <SimpleSelectField
            label="区域"
            value={value.market || DEFAULT_WALLPAPER_MARKET}
            onChange={(market) => update('bing', { market })}
            options={MARKET_OPTIONS}
          />
          <SimpleSelectField
            label="画质"
            value={value.quality}
            onChange={(quality) => update('bing', { quality: quality as SimpleResourceOptions['bing']['quality'] })}
            options={[{ id: 'highDef', label: '高清 (1080p)' }, { id: 'ultraHighDef', label: '超高清 (4K)' }]}
          />
          <SimpleNumberField
            label="候选数量"
            min={1}
            max={20}
            value={value.count}
            onChange={(count) => update('bing', { count })}
            description="获取后从中挑选一张"
          />
        </div>
        <SimpleSelectionFields
          selection={value.selection}
          index={value.selectionIndex}
          onSelectionChange={(selection) => update('bing', { selection })}
          onIndexChange={(selectionIndex) => update('bing', { selectionIndex })}
        />
      </div>
    );
  }

  if (settings.resource === 'spotlight') {
    const value = options.spotlight;
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SimpleSelectField
            label="图片来源"
            value={value.source}
            onChange={(source) => update('spotlight', { source: source as SimpleResourceOptions['spotlight']['source'] })}
            options={[{ id: 'online', label: '在线聚焦图库' }, { id: 'local', label: '本机缓存' }]}
          />
          {value.source === 'online' && (
            <SimpleSelectField
              label="区域"
              value={value.market || DEFAULT_WALLPAPER_MARKET}
              onChange={(market) => update('spotlight', { market })}
              options={MARKET_OPTIONS}
            />
          )}
          <SimpleNumberField
            label="候选数量"
            min={1}
            max={100}
            value={value.limit}
            onChange={(limit) => update('spotlight', { limit })}
          />
        </div>
        <SimpleSelectionFields
          selection={value.selection}
          index={value.selectionIndex}
          onSelectionChange={(selection) => update('spotlight', { selection })}
          onIndexChange={(selectionIndex) => update('spotlight', { selectionIndex })}
        />
      </div>
    );
  }

  if (settings.resource === 'timeline') {
    const value = options.timeline;
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SimpleSelectField
            label="内容模式"
            value={value.mode}
            onChange={(mode) => update('timeline', { mode: mode as SimpleResourceOptions['timeline']['mode'] })}
            options={[
              { id: 'random', label: '随机' },
              { id: 'latest', label: '最新' },
              { id: 'trending', label: '热门' },
              { id: 'topic', label: '专题' },
            ]}
          />
          {value.mode === 'topic' && (
            <SimpleTextField
              label="专题 ID"
              value={value.topic}
              placeholder="例如：123"
              onChange={(topic) => update('timeline', { topic })}
              description="从拾光壁纸专题页获取"
            />
          )}
        </div>
        <SimpleSelectionFields
          selection={value.selection}
          index={value.selectionIndex}
          onSelectionChange={(selection) => update('timeline', { selection })}
          onIndexChange={(selectionIndex) => update('timeline', { selectionIndex })}
        />
      </div>
    );
  }

  if (settings.resource === 'cnu') {
    const value = options.cnu;
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SimpleSelectField
            label="栏目"
            value={value.section}
            onChange={(section) => update('cnu', { section: section as SimpleResourceOptions['cnu']['section'] })}
            options={[
              { id: 'selected', label: '精选' },
              { id: 'inspiration', label: '灵感' },
              { id: 'discovery', label: '发现' },
            ]}
          />
          {value.section !== 'selected' && (
            <>
              <SimpleSelectField
                label="排序"
                value={value.order}
                onChange={(order) => update('cnu', { order: order as SimpleResourceOptions['cnu']['order'] })}
                options={[
                  { id: 'recommend', label: '推荐' },
                  { id: 'hot', label: '热门' },
                  { id: 'recent', label: '最新' },
                ]}
              />
              <SimpleTextField
                label="分类 ID"
                value={value.categoryId}
                placeholder="0 表示全部"
                onChange={(categoryId) => update('cnu', { categoryId })}
              />
            </>
          )}
          <SimpleNumberField label="页码" min={1} value={value.page} onChange={(page) => update('cnu', { page })} />
          <SimpleNumberField label="每页数量" min={1} max={100} value={value.limit} onChange={(limit) => update('cnu', { limit })} />
        </div>
        <div className="flex flex-wrap items-start gap-4">
          <SimpleSelectionFields
            label="选择作品"
            selection={value.workSelection}
            index={value.workIndex}
            onSelectionChange={(workSelection) => update('cnu', { workSelection })}
            onIndexChange={(workIndex) => update('cnu', { workIndex })}
          />
          <SimpleSelectionFields
            label="选择图片"
            selection={value.imageSelection}
            index={value.imageIndex}
            onSelectionChange={(imageSelection) => update('cnu', { imageSelection })}
            onIndexChange={(imageIndex) => update('cnu', { imageIndex })}
          />
        </div>
      </div>
    );
  }

  if (settings.resource === 'pixiv') {
    const value = options.pixiv;
    const isR18 = isPixivR18RankMode(value.mode);
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SimpleSelectField
            label="排行榜"
            value={value.mode}
            onChange={(mode) => update('pixiv', { mode })}
            options={PIXIV_RANK_MODES.map((mode) => ({ id: mode.id, label: mode.label }))}
          />
          <SimpleTextField
            label="榜单日期"
            type="date"
            value={value.rankingDate}
            onChange={(rankingDate) => update('pixiv', { rankingDate })}
            description="留空使用最新一期"
          />
          <SimpleNumberField label="页码" min={1} value={value.page} onChange={(page) => update('pixiv', { page })} />
          <SimpleNumberField label="榜单数量" min={1} max={100} value={value.limit} onChange={(limit) => update('pixiv', { limit })} />
        </div>
        {isR18 && <Description>R18 榜单需要先在设置中启用 NSFW 内容，否则执行时会报错。</Description>}
        <div className="flex flex-wrap items-start gap-4">
          <SimpleSelectionFields
            label="选择作品"
            selection={value.workSelection}
            index={value.workIndex}
            onSelectionChange={(workSelection) => update('pixiv', { workSelection })}
            onIndexChange={(workIndex) => update('pixiv', { workIndex })}
          />
          <SimpleSelectionFields
            label="选择图片"
            selection={value.imageSelection}
            index={value.imageIndex}
            onSelectionChange={(imageSelection) => update('pixiv', { imageSelection })}
            onIndexChange={(imageIndex) => update('pixiv', { imageIndex })}
          />
        </div>
      </div>
    );
  }

  if (settings.resource === 'im') {
    const value = options.im;
    const sources = catalog?.intelligent_market ?? [];
    const selected = sources.find((item) => item.id === value.sourceId);
    const fields: ParameterField[] = (selected?.parameters ?? [])
      .filter((parameter) => parameter.enabled !== false && parameter.key && !parameter.key.startsWith('_'))
      .map((parameter) => {
        const rawType = String(parameter.type || 'string').toLowerCase();
        const choices = rawType === 'enum' && Array.isArray(parameter.options) ? parameter.options : [];
        const friendly = parameter.friendly_options ?? [];
        const stored = Object.prototype.hasOwnProperty.call(value.parameters, parameter.key)
          ? value.parameters[parameter.key]
          : parameter.default_value;
        const kind: ParameterField['kind'] = rawType === 'boolean' ? 'boolean'
          : rawType === 'integer' || rawType === 'number' ? 'number'
            : rawType === 'enum' && choices.length ? 'select' : 'text';
        return {
          key: parameter.key,
          label: parameter.friendly_name || parameter.name || parameter.key,
          required: Boolean(parameter.required),
          kind,
          value: stored,
          options: choices.map((choice, index) => ({
            id: String(choice),
            label: String(friendly[index] ?? choice),
          })),
        };
      });
    return (
      <div className="space-y-4">
        <SimpleSelectField
          label="IntelliMarkets 来源"
          value={value.sourceId}
          options={sources.map((source) => ({ id: source.id, label: source.friendly_name }))}
          onChange={(sourceId) => update('im', { sourceId, parameters: {} })}
          description={!catalog ? '正在读取可用来源…' : !sources.length ? '没有可用的来源，请先在 IntelliMarkets 页面添加。' : selected?.intro || undefined}
          className="sm:max-w-md"
        />
        {selected && fields.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map((field) => (
              <ParameterControl
                key={field.key}
                field={field}
                onChange={(next) => update('im', { parameters: { ...value.parameters, [field.key]: next } })}
              />
            ))}
          </div>
        )}
        {selected && fields.length === 0 && <Description>这个来源不需要额外参数，直接保存即可。</Description>}
      </div>
    );
  }

  const value = options.ltws;
  const sources = (catalog?.wallpaper_sources ?? []).filter((source) => source.enabled !== false && !source.invalid);
  const selectedSource = sources.find((source) => source.identifier === value.sourceId);
  const apis = selectedSource?.apis ?? [];
  const selectedApi = apis.find((api) => api.name === value.apiName);
  const fields: ParameterField[] = (selectedApi?.parameters ?? [])
    .filter((parameter) => !parameter.hidden && parameter.key)
    .map((parameter) => {
      const choices = parameter.type === 'choice' && Array.isArray(parameter.choices) ? parameter.choices : [];
      const stored = Object.prototype.hasOwnProperty.call(value.parameters, parameter.key)
        ? value.parameters[parameter.key]
        : parameter.default;
      const kind: ParameterField['kind'] = parameter.type === 'boolean' ? 'boolean'
        : choices.length ? 'select' : 'text';
      return {
        key: parameter.key,
        label: parameter.label || parameter.key,
        kind,
        value: stored,
        placeholder: parameter.placeholder,
        description: parameter.description,
        options: choices.map((choice) => ({ id: choice, label: choice })),
      };
    });
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SimpleSelectField
          label="壁纸源"
          value={value.sourceId}
          options={sources.map((source) => ({ id: source.identifier, label: source.name }))}
          onChange={(sourceId) => update('ltws', { sourceId, apiName: '', parameters: {} })}
          description={!catalog ? '正在读取可用壁纸源…' : !sources.length ? '没有已启用的壁纸源，请先在壁纸源页面启用。' : selectedSource?.description || undefined}
        />
        <SimpleSelectField
          label="API"
          value={value.apiName}
          options={apis.map((api) => ({ id: api.name, label: api.description ? `${api.name} · ${api.description}` : api.name }))}
          onChange={(apiName) => update('ltws', { apiName, parameters: {} })}
          isDisabled={!selectedSource || !apis.length}
          description={!selectedSource ? '请先选择壁纸源' : !apis.length ? '这个壁纸源没有可用 API' : selectedApi?.description || undefined}
        />
      </div>
      {selectedApi && fields.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((field) => (
            <ParameterControl
              key={field.key}
              field={field}
              onChange={(next) => update('ltws', { parameters: { ...value.parameters, [field.key]: next } })}
            />
          ))}
        </div>
      )}
      {selectedApi && fields.length === 0 && <Description>这个 API 不需要额外参数，直接保存即可。</Description>}
    </div>
  );
}
