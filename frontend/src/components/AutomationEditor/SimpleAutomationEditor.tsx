import { Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import type { AutomationRuntime } from './types';
import type { AutomationDocument, AutomationResourceCatalogView, SimpleAutomationSettings } from './types';
import { applySimpleSettings, normalizeSimpleSettings } from './types';
import SimpleSourceFields from './simple/SimpleSourceFields';
import SimpleSummaryPanel from './simple/SimpleSummaryPanel';
import SimpleTriggerFields from './simple/SimpleTriggerFields';

interface SimpleAutomationEditorProps {
  document: AutomationDocument;
  resourceCatalog?: AutomationResourceCatalogView | null;
  runtime?: AutomationRuntime | null;
  onChange: (document: AutomationDocument) => void;
}

export default function SimpleAutomationEditor({
  document,
  resourceCatalog = null,
  runtime = null,
  onChange,
}: SimpleAutomationEditorProps) {
  const settings = useMemo(() => normalizeSimpleSettings(document.simple), [document.simple]);

  const change = (patch: Partial<SimpleAutomationSettings>) => {
    onChange(applySimpleSettings(document, { ...settings, ...patch }));
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-background">
      <div className="mx-auto max-w-6xl space-y-5 p-5 sm:p-8">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-soft-foreground">
            <Sparkles size={20} />
          </span>
          <div>
            <h2 className="text-lg font-semibold">创建自动换壁纸任务</h2>
            <p className="mt-1 text-sm text-muted">只需决定什么时候更换、从哪里获取壁纸。保存并启用后，应用会在后台自动执行。</p>
          </div>
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-5">
            <SimpleTriggerFields settings={settings} onChange={change} />
            <SimpleSourceFields settings={settings} catalog={resourceCatalog} onChange={change} />
          </div>
          <aside className="min-w-0 lg:sticky lg:top-5">
            <SimpleSummaryPanel
              document={document}
              settings={settings}
              catalog={resourceCatalog}
              runtime={runtime}
              onDescriptionChange={(description) => onChange({ ...document, description })}
            />
          </aside>
        </div>
      </div>
    </div>
  );
}
