import { useEffect, useRef, useState } from 'react';
import { toast } from '@heroui/react';
import {
  applyDynamicWallpaperScene,
  getDynamicWallpaperScene,
  saveDynamicWallpaperScene,
} from '@/api/backend';
import type { DynamicWallpaperScene, DynamicWidgetInstance } from '@/api/backend';
import type { WidgetDragStatus } from '@/components/DynamicDesktop';
import {
  defaultSettings,
  settingsSchemaFor,
  useWidgetDefinitions,
  widgetMinimumSize,
} from '@/components/widgets/registry';
import type { WidgetDefinition, WidgetSettingDescriptor } from '@/components/widgets/registry';
import { usePlugins } from '@/plugins/context';

export type AlignMode = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom' | 'fill';
export type PendingAction = '' | 'save' | 'apply';

const HISTORY_LIMIT = 50;

interface EditOptions {
  history?: boolean;
  coalesceKey?: string;
}

export interface WidgetSceneEditor {
  scene: DynamicWallpaperScene;
  widgets: DynamicWidgetInstance[];
  definitions: WidgetDefinition[];
  selected: DynamicWidgetInstance | null;
  selectedId: string | null;
  selectedDefinition: WidgetDefinition | null;
  selectedMinimum: { width: number; height: number };
  selectedIndex: number;
  settingsSchema: WidgetSettingDescriptor[];
  dirty: boolean;
  pending: PendingAction;
  canUndo: boolean;
  canRedo: boolean;
  dragStatus: WidgetDragStatus | null;
  setSelectedId: (id: string | null) => void;
  setDragStatus: (status: WidgetDragStatus | null) => void;
  setWidgets: (next: DynamicWidgetInstance[]) => void;
  updateSelected: (updates: Partial<DynamicWidgetInstance>, coalesceKey?: string) => void;
  updateSettings: (key: string, value: unknown) => void;
  resetSettings: () => void;
  createWidget: (type: string, centerPercent?: { x: number; y: number }) => void;
  duplicateWidget: (id: string) => void;
  deleteWidget: (id: string) => void;
  duplicateSelected: () => void;
  deleteSelected: () => void;
  moveLayer: (mode: 'up' | 'down' | 'top' | 'bottom') => void;
  moveWidgetLayer: (id: string, mode: 'up' | 'down' | 'top' | 'bottom') => void;
  alignSelected: (mode: AlignMode) => void;
  undo: () => void;
  redo: () => void;
  persist: (apply: boolean) => Promise<void>;
}

export function useWidgetSceneEditor(initialScene: DynamicWallpaperScene): WidgetSceneEditor {
  const definitions = useWidgetDefinitions();
  const { contributions } = usePlugins();
  const [scene, setScene] = useState<DynamicWallpaperScene>(initialScene);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>('');
  const [dirty, setDirty] = useState(false);
  const [dragStatus, setDragStatus] = useState<WidgetDragStatus | null>(null);
  const [past, setPast] = useState<DynamicWidgetInstance[][]>([]);
  const [future, setFuture] = useState<DynamicWidgetInstance[][]>([]);
  const editVersionRef = useRef(0);
  const dragSnapshotRef = useRef<DynamicWidgetInstance[] | null>(null);
  const prevDragActiveRef = useRef(false);
  const lastPushRef = useRef<{ key: string; time: number } | null>(null);

  const widgets = scene.widgets;
  const pushPast = (snapshot: DynamicWidgetInstance[], coalesceKey?: string) => {
    const now = Date.now();
    if (coalesceKey && lastPushRef.current && lastPushRef.current.key === coalesceKey && now - lastPushRef.current.time < 1200) {
      lastPushRef.current.time = now;
      setFuture([]);
      return;
    }
    lastPushRef.current = coalesceKey ? { key: coalesceKey, time: now } : null;
    setPast((current) => [...current.slice(-(HISTORY_LIMIT - 1)), snapshot]);
    setFuture([]);
  };

  const edit = (next: DynamicWidgetInstance[], options: EditOptions = {}) => {
    const { history = true, coalesceKey } = options;
    if (history) pushPast(scene.widgets, coalesceKey);
    editVersionRef.current += 1;
    setDirty(true);
    setScene((current) => ({ ...current, widgets: next }));
  };

  const setWidgets = (next: DynamicWidgetInstance[]) => edit(next, { history: false });

  const undo = () => {
    if (!past.length) return;
    const previous = past[past.length - 1];
    setPast(past.slice(0, -1));
    setFuture([scene.widgets, ...future].slice(0, HISTORY_LIMIT));
    lastPushRef.current = null;
    editVersionRef.current += 1;
    setDirty(true);
    setScene((current) => ({ ...current, widgets: previous }));
  };

  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setFuture(future.slice(1));
    setPast([...past.slice(-(HISTORY_LIMIT - 1)), scene.widgets]);
    lastPushRef.current = null;
    editVersionRef.current += 1;
    setDirty(true);
    setScene((current) => ({ ...current, widgets: next }));
  };

  const dragActive = dragStatus !== null;
  useEffect(() => {
    if (!prevDragActiveRef.current && dragActive) dragSnapshotRef.current = scene.widgets;
    if (prevDragActiveRef.current && !dragActive && dragSnapshotRef.current) {
      const snapshot = dragSnapshotRef.current;
      dragSnapshotRef.current = null;
      if (snapshot !== scene.widgets) pushPast(snapshot);
    }
    prevDragActiveRef.current = dragActive;
  });

  const selected = widgets.find((widget) => widget.id === selectedId) ?? null;
  const selectedDefinition = selected ? definitions.find((definition) => definition.type === selected.type) ?? null : null;
  const selectedMinimum = selected ? widgetMinimumSize(selected.type) : { width: 8, height: 8 };
  const selectedIndex = selected ? widgets.findIndex((widget) => widget.id === selected.id) + 1 : 0;
  const settingsSchema = selected ? settingsSchemaFor(selected, contributions.widgets) : [];

  const updateSelected = (updates: Partial<DynamicWidgetInstance>, coalesceKey?: string) => {
    if (!selected) return;
    const minimum = widgetMinimumSize(selected.type);
    edit(widgets.map((widget) => {
      if (widget.id !== selected.id) return widget;
      const next = { ...widget, ...updates };
      next.width = Math.max(minimum.width, Math.min(100, next.width));
      next.height = Math.max(minimum.height, Math.min(100, next.height));
      next.x = Math.max(0, Math.min(100 - next.width, next.x));
      next.y = Math.max(0, Math.min(100 - next.height, next.y));
      return next;
    }), { coalesceKey });
  };

  const updateSettings = (key: string, value: unknown) => {
    if (!selected) return;
    updateSelected({ settings: { ...selected.settings, [key]: value } }, `settings:${selected.id}:${key}`);
  };

  const resetSettings = () => {
    if (!selected) return;
    updateSelected({ settings: defaultSettings(settingsSchemaFor(selected, contributions.widgets)) });
  };

  const createWidget = (type: string, centerPercent?: { x: number; y: number }) => {
    const definition = definitions.find((item) => item.type === type);
    if (!definition) return;
    const centerX = centerPercent?.x ?? 50;
    const centerY = centerPercent?.y ?? 50;
    const widget: DynamicWidgetInstance = {
      id: `widget-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      type,
      x: Math.round(Math.max(0, Math.min(100 - definition.width, centerX - definition.width / 2))),
      y: Math.round(Math.max(0, Math.min(100 - definition.height, centerY - definition.height / 2))),
      width: definition.width,
      height: definition.height,
      opacity: 1,
      background_opacity: 1,
      background_blur: true,
      text_scale: 1,
      text_color: 'auto',
      accent_color: '',
      glass_effect: 'none',
      settings: defaultSettings(definition.settings),
    };
    edit([...widgets, widget]);
    setSelectedId(widget.id);
  };

  const duplicateWidget = (id: string) => {
    const source = widgets.find((widget) => widget.id === id);
    if (!source) return;
    const clone: DynamicWidgetInstance = {
      ...source,
      id: `widget-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      x: Math.min(Math.max(0, source.x + 2), 100 - source.width),
      y: Math.min(Math.max(0, source.y + 2), 100 - source.height),
      settings: { ...source.settings },
    };
    const index = widgets.findIndex((widget) => widget.id === id);
    const next = [...widgets];
    next.splice(index + 1, 0, clone);
    edit(next);
    setSelectedId(clone.id);
  };

  const deleteWidget = (id: string) => {
    edit(widgets.filter((widget) => widget.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  const duplicateSelected = () => {
    if (selected) duplicateWidget(selected.id);
  };

  const deleteSelected = () => {
    if (selected) deleteWidget(selected.id);
  };

  const moveWidgetLayer = (id: string, mode: 'up' | 'down' | 'top' | 'bottom') => {
    const index = widgets.findIndex((widget) => widget.id === id);
    if (index < 0) return;
    const next = [...widgets];
    const [widget] = next.splice(index, 1);
    if (mode === 'top') next.push(widget);
    else if (mode === 'bottom') next.unshift(widget);
    else next.splice(Math.max(0, Math.min(next.length, index + (mode === 'up' ? 1 : -1))), 0, widget);
    edit(next);
  };

  const moveLayer = (mode: 'up' | 'down' | 'top' | 'bottom') => {
    if (selected) moveWidgetLayer(selected.id, mode);
  };

  const alignSelected = (mode: AlignMode) => {
    if (!selected) return;
    if (mode === 'fill') {
      updateSelected({ x: 0, y: 0, width: 100, height: 100 });
      return;
    }
    if (mode === 'left') updateSelected({ x: 0 });
    else if (mode === 'center-x') updateSelected({ x: (100 - selected.width) / 2 });
    else if (mode === 'right') updateSelected({ x: 100 - selected.width });
    else if (mode === 'top') updateSelected({ y: 0 });
    else if (mode === 'center-y') updateSelected({ y: (100 - selected.height) / 2 });
    else if (mode === 'bottom') updateSelected({ y: 100 - selected.height });
  };

  const nudgeSelected = (dx: number, dy: number) => {
    if (!selected) return;
    updateSelected({ x: selected.x + dx, y: selected.y + dy }, `nudge:${selected.id}`);
  };

  const shortcutRef = useRef({ selected, undo, redo, duplicateSelected, deleteSelected, nudgeSelected, clearSelection: () => setSelectedId(null) });
  shortcutRef.current = { selected, undo, redo, duplicateSelected, deleteSelected, nudgeSelected, clearSelection: () => setSelectedId(null) };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const actions = shortcutRef.current;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) actions.redo();
        else actions.undo();
        return;
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        actions.redo();
        return;
      }
      if (!actions.selected) return;
      if (mod && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        actions.duplicateSelected();
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        actions.deleteSelected();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        actions.clearSelection();
        return;
      }
      const step = event.shiftKey ? 5 : 1;
      if (event.key === 'ArrowLeft') { event.preventDefault(); actions.nudgeSelected(-step, 0); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); actions.nudgeSelected(step, 0); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); actions.nudgeSelected(0, -step); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); actions.nudgeSelected(0, step); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const persist = async (apply: boolean) => {
    if (pending) return;
    setPending(apply ? 'apply' : 'save');
    const editVersion = editVersionRef.current;
    try {
      const latest = await getDynamicWallpaperScene();
      const payload = { ...latest, widgets: scene.widgets };
      if (apply) {
        const result = await applyDynamicWallpaperScene(payload);
        const unchanged = editVersionRef.current === editVersion;
        setScene((current) => unchanged || !current
          ? result.scene
          : { ...result.scene, widgets: current.widgets });
        toast.success(result.status.last_operation === 'apply-scene-requested' ? '布局已保存并排队应用' : '布局已保存并开始应用', {
          description: unchanged ? undefined : '保存期间产生的改动尚未提交。',
        });
      } else {
        const saved = await saveDynamicWallpaperScene(payload);
        const unchanged = editVersionRef.current === editVersion;
        setScene((current) => unchanged || !current
          ? saved
          : { ...saved, widgets: current.widgets });
        toast.success('布局已保存', {
          description: unchanged ? undefined : '保存期间产生的改动尚未提交。',
        });
      }
      setDirty(editVersionRef.current !== editVersion);
    } catch (error) {
      toast.danger(apply ? '应用失败' : '保存失败', { description: error instanceof Error ? error.message : String(error), timeout: 0 });
    } finally {
      setPending('');
    }
  };

  return {
    scene,
    widgets,
    definitions,
    selected,
    selectedId,
    selectedDefinition,
    selectedMinimum,
    selectedIndex,
    settingsSchema,
    dirty,
    pending,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    dragStatus,
    setSelectedId,
    setDragStatus,
    setWidgets,
    updateSelected,
    updateSettings,
    resetSettings,
    createWidget,
    duplicateWidget,
    deleteWidget,
    duplicateSelected,
    deleteSelected,
    moveLayer,
    moveWidgetLayer,
    alignSelected,
    undo,
    redo,
    persist,
  };
}
