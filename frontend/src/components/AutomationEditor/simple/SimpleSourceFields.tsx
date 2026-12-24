import { Button, Card, Description, Switch, ToggleButton } from '@heroui/react';
import { FolderOpen, Globe, Heart, Image, X } from 'lucide-react';
import { selectAutomationDirectory, selectAutomationLocalImage } from '@/api/backend';
import type { AutomationResourceCatalogView, SimpleAutomationSettings, SimpleResourceId } from '../types';
import { SIMPLE_RESOURCE_LABELS } from '../types';
import { SimpleOptionButton, SimpleSelectField } from './SimpleControls';
import SimpleResourceFields from './SimpleResourceFields';

const SOURCES = [
  { id: 'folder', label: '本地文件夹', description: '轮换文件夹中的图片', icon: FolderOpen },
  { id: 'favorites', label: '收藏夹', description: '轮换收藏的壁纸', icon: Heart },
  { id: 'file', label: '一张本地图片', description: '每次使用固定图片', icon: Image },
  { id: 'resource', label: '在线壁纸', description: '自动获取新的壁纸', icon: Globe },
] as const;

const RESOURCE_IDS: SimpleResourceId[] = ['bing', 'spotlight', 'timeline', 'cnu', 'pixiv', 'im', 'ltws'];

const ORDER_OPTIONS = [
  { id: 'shuffle', label: '随机不重复' },
  { id: 'sequential', label: '按顺序' },
];

export default function SimpleSourceFields({
  settings,
  catalog,
  onChange,
}: {
  settings: SimpleAutomationSettings;
  catalog: AutomationResourceCatalogView | null;
  onChange: (patch: Partial<SimpleAutomationSettings>) => void;
}) {
  const favoriteFolders = catalog?.favorite_folders ?? [];

  return (
    <Card>
      <Card.Header>
        <div className="flex items-center gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-soft-foreground">2</span>
          <div>
            <Card.Title>壁纸从哪里来？</Card.Title>
            <Card.Description>每次执行时会从选定的来源中选择一张壁纸</Card.Description>
          </div>
        </div>
      </Card.Header>
      <Card.Content className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2">
          {SOURCES.map(({ id, label, description, icon }) => (
            <SimpleOptionButton
              key={id}
              selected={settings.source === id}
              icon={icon}
              title={label}
              description={description}
              onPress={() => {
                if (id === settings.source) return;
                const pathBound = id === 'folder' || id === 'file' || settings.source === 'folder' || settings.source === 'file';
                onChange({ source: id, ...(pathBound ? { path: '' } : {}) });
              }}
            />
          ))}
        </div>

        <div className="space-y-4 rounded-xl bg-surface-secondary p-4">
          {settings.source === 'folder' && (
            <>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  onPress={async () => {
                    const path = await selectAutomationDirectory();
                    if (path) onChange({ path });
                  }}
                >
                  <FolderOpen size={15} />选择文件夹
                </Button>
                <span className="min-w-0 flex-1 truncate text-sm text-muted" title={settings.path || undefined}>
                  {settings.path || '尚未选择文件夹'}
                </span>
                {settings.path && (
                  <Button isIconOnly size="sm" variant="ghost" aria-label="清除已选文件夹" onPress={() => onChange({ path: '' })}>
                    <X size={14} />
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-end gap-4">
                <SimpleSelectField
                  className="w-48"
                  label="轮换顺序"
                  value={settings.folderOrder}
                  options={ORDER_OPTIONS}
                  onChange={(value) => onChange({ folderOrder: value as SimpleAutomationSettings['folderOrder'] })}
                  description="随机不重复会等本轮全部轮完后再重新开始"
                />
                <div className="flex h-9 items-center">
                  <Switch isSelected={settings.recursive} onChange={(recursive) => onChange({ recursive })}>
                    <Switch.Control><Switch.Thumb /></Switch.Control>
                    <Switch.Content>包含子文件夹</Switch.Content>
                  </Switch>
                </div>
              </div>
              <Description>每次执行都会重新扫描文件夹，新加入的图片会自动进入轮换队列。</Description>
            </>
          )}

          {settings.source === 'favorites' && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <SimpleSelectField
                  label="收藏夹"
                  value={settings.favoriteFolderId}
                  options={favoriteFolders.map((folder) => ({ id: folder.id, label: folder.name }))}
                  onChange={(favoriteFolderId) => onChange({ favoriteFolderId })}
                  description={!catalog
                    ? '正在读取收藏夹…'
                    : favoriteFolders.length
                      ? '每次执行会从该收藏夹中轮换一张壁纸'
                      : '还没有收藏夹，请先在收藏页面创建收藏夹'}
                />
                <SimpleSelectField
                  label="轮换顺序"
                  value={settings.favoriteOrder}
                  options={ORDER_OPTIONS}
                  onChange={(value) => onChange({ favoriteOrder: value as SimpleAutomationSettings['favoriteOrder'] })}
                  description="随机不重复会等本轮全部轮完后再重新开始"
                />
              </div>
              <Description>收藏图片尚未下载到本地时，执行时会自动下载后再设为壁纸。</Description>
            </>
          )}

          {settings.source === 'file' && (
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onPress={async () => {
                  const path = await selectAutomationLocalImage();
                  if (path) onChange({ path });
                }}
              >
                <FolderOpen size={15} />选择图片
              </Button>
              <span className="min-w-0 flex-1 truncate text-sm text-muted" title={settings.path || undefined}>
                {settings.path || '尚未选择图片'}
              </span>
              {settings.path && (
                <Button isIconOnly size="sm" variant="ghost" aria-label="清除已选图片" onPress={() => onChange({ path: '' })}>
                  <X size={14} />
                </Button>
              )}
            </div>
          )}

          {settings.source === 'resource' && (
            <>
              <div className="space-y-2">
                <span className="text-xs font-medium text-muted">在线来源</span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {RESOURCE_IDS.map((resourceId) => (
                    <ToggleButton
                      key={resourceId}
                      size="sm"
                      isSelected={settings.resource === resourceId}
                      onChange={() => onChange({ resource: resourceId })}
                      className="h-9 justify-start px-3 text-xs"
                    >
                      {SIMPLE_RESOURCE_LABELS[resourceId]}
                    </ToggleButton>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background p-4">
                <SimpleResourceFields settings={settings} catalog={catalog} onChange={onChange} />
              </div>
            </>
          )}
        </div>
      </Card.Content>
    </Card>
  );
}
