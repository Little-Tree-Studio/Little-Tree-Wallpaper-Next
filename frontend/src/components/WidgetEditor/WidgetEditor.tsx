import { useRef, useState } from 'react';
import { Tabs, toast } from '@heroui/react';
import { Blocks, Layers } from 'lucide-react';
import type { DisplayResolution, DynamicWallpaperScene } from '@/api/backend';
import { closeDynamicWidgetEditor } from '@/api/backend';
import EditorCanvas from './EditorCanvas';
import EditorHeader from './EditorHeader';
import LayersPanel from './LayersPanel';
import WidgetInspector from './WidgetInspector';
import WidgetLibrary from './WidgetLibrary';
import type { LibraryDrag } from './WidgetLibrary';
import { useWidgetSceneEditor } from './useWidgetSceneEditor';
import { LIQUID_GLASS_SUPPORTED } from '@/components/widgets/LiquidGlass';

interface WidgetEditorProps {
  initialScene: DynamicWallpaperScene;
  displays: DisplayResolution[];
}

const FALLBACK_DISPLAY: DisplayResolution = { id: 'fallback', name: '主显示器', width: 1920, height: 1080, is_primary: true };

export default function WidgetEditor({ initialScene, displays }: WidgetEditorProps) {
  const editor = useWidgetSceneEditor(initialScene);
  const [displayId, setDisplayId] = useState(
    () => (displays.find((item) => item.is_primary) ?? displays[0])?.id ?? '',
  );
  const [query, setQuery] = useState('');
  const [panel, setPanel] = useState<'library' | 'layers'>('library');
  const [libraryDrag, setLibraryDrag] = useState<LibraryDrag | null>(null);
  const [showDesktopChrome, setShowDesktopChrome] = useState(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const display = displays.find((item) => item.id === displayId) ?? displays[0] ?? FALLBACK_DISPLAY;

  const close = () => {
    void closeDynamicWidgetEditor().catch((error: unknown) => {
      toast.danger('无法关闭编辑器', { description: error instanceof Error ? error.message : String(error) });
    });
  };

  const dragDefinition = libraryDrag ? editor.definitions.find((definition) => definition.type === libraryDrag.type) : null;
  const DragIcon = dragDefinition?.icon;

  return (
    <div className="flex size-full min-h-0 flex-col bg-background text-foreground">
      <EditorHeader
        dirty={editor.dirty}
        widgetCount={editor.widgets.length}
        displays={displays}
        displayId={display.id}
        onDisplayChange={setDisplayId}
        pending={editor.pending}
        canUndo={editor.canUndo}
        canRedo={editor.canRedo}
        onUndo={editor.undo}
        onRedo={editor.redo}
        onSave={() => void editor.persist(false)}
        onApply={() => void editor.persist(true)}
        onClose={close}
      />

      <main
        className="grid min-h-0 flex-1 grid-cols-[11rem_minmax(0,1fr)_15rem] lg:grid-cols-[14rem_minmax(0,1fr)_18rem]"
        inert={editor.pending !== ''}
        aria-busy={editor.pending !== ''}
      >
        <aside className="flex min-h-0 min-w-0 flex-col border-r border-border bg-surface">
          <Tabs
            selectedKey={panel}
            onSelectionChange={(key) => setPanel(key as 'library' | 'layers')}
            className="flex min-h-0 flex-1 flex-col"
          >
            <Tabs.ListContainer className="shrink-0 border-b border-border px-3">
              <Tabs.List aria-label="组件与图层" className="w-full">
                <Tabs.Tab id="library"><Blocks size={14} /><span className="whitespace-nowrap text-xs"><span className="lg:hidden">组件</span><span className="hidden lg:inline">组件库</span></span><Tabs.Indicator /></Tabs.Tab>
                <Tabs.Tab id="layers"><Layers size={14} /><span className="text-xs">图层</span><Tabs.Indicator /></Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
            <Tabs.Panel id="library" className="flex min-h-0 flex-1 flex-col pt-2">
              <WidgetLibrary
                definitions={editor.definitions}
                query={query}
                onQueryChange={setQuery}
                canvasRef={canvasRef}
                onCreate={editor.createWidget}
                onDragChange={setLibraryDrag}
              />
            </Tabs.Panel>
            <Tabs.Panel id="layers" className="flex min-h-0 flex-1 flex-col">
              <LayersPanel
                widgets={editor.widgets}
                definitions={editor.definitions}
                selectedId={editor.selectedId}
                onSelect={editor.setSelectedId}
                onMove={editor.moveWidgetLayer}
                onDelete={editor.deleteWidget}
              />
            </Tabs.Panel>
          </Tabs>
        </aside>

        <section className="flex min-h-0 min-w-0 p-3">
          <EditorCanvas
            scene={editor.scene}
            display={display}
            selectedId={editor.selectedId}
            canvasRef={canvasRef}
            dragStatus={editor.dragStatus}
            libraryDragActive={libraryDrag?.overCanvas ?? false}
            showDesktopChrome={showDesktopChrome}
            onToggleDesktopChrome={() => setShowDesktopChrome((value) => !value)}
            onSelect={editor.setSelectedId}
            onChange={editor.setWidgets}
            onDragStatusChange={editor.setDragStatus}
            onRequestDelete={editor.deleteWidget}
            onRequestDuplicate={editor.duplicateWidget}
          />
        </section>

        <aside className="flex min-h-0 min-w-0 flex-col p-3 pl-0">
          <WidgetInspector
            selected={editor.selected}
            definition={editor.selectedDefinition}
            minimum={editor.selectedMinimum}
            index={editor.selectedIndex}
            settingsSchema={editor.settingsSchema}
            display={display}
            canRefract={LIQUID_GLASS_SUPPORTED && editor.scene.background.type === 'image' && Boolean(editor.scene.background.path)}
            onUpdate={editor.updateSelected}
            onUpdateSettings={editor.updateSettings}
            onResetSettings={editor.resetSettings}
            onAlign={editor.alignSelected}
            onMoveLayer={editor.moveLayer}
            onDuplicate={editor.duplicateSelected}
            onDelete={editor.deleteSelected}
            onClearSelection={() => editor.setSelectedId(null)}
          />
        </aside>
      </main>

      <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-border bg-surface px-4 text-[11px] text-muted">
        <span className="tabular-nums">{editor.widgets.length} 个组件 · 1% 网格</span>
        <span className="hidden md:inline">{display.name} · {display.width} × {display.height}</span>
        <span className="ml-auto hidden lg:inline">方向键移动 · Ctrl+D 复制 · Delete 删除</span>
      </footer>

      {libraryDrag && (
        <div
          className={`pointer-events-none fixed z-[100] flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium shadow-xl backdrop-blur-md ${
            libraryDrag.overCanvas
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-surface/95 text-foreground'
          }`}
          style={{ left: libraryDrag.clientX, top: libraryDrag.clientY }}
        >
          {DragIcon && <DragIcon size={15} />}
          <span>{libraryDrag.label}</span>
          <span className="opacity-60">{libraryDrag.overCanvas ? '松开放置' : '拖到画布'}</span>
        </div>
      )}
    </div>
  );
}
