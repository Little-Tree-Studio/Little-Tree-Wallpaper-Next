import { Alert, Card, Chip } from '@heroui/react';
import { AlertCircle, CalendarClock, Clock3, Image } from 'lucide-react';
import type { AutomationDocument, AutomationResourceCatalogView, AutomationRuntime, SimpleAutomationSettings } from '../types';
import { describeSimpleSource, describeSimpleTrigger, getSimpleSettingsIssues } from '../types';
import { SimpleTextField } from './SimpleControls';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function nextRunLabel(settings: SimpleAutomationSettings): string {
  if (settings.trigger === 'interval') {
    return `启用后立即运行一次，之后${describeSimpleTrigger(settings)}运行一次`;
  }
  if (settings.trigger === 'startup') return '下次启动小树壁纸时';
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(settings.scheduleTime);
  if (!match) return '执行时间无效';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!settings.scheduleDays.length) return '未选择执行日期';
  const now = new Date();
  const weekdayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  for (let offset = 0; offset <= 8; offset += 1) {
    const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute, 0, 0);
    if (candidate.getTime() <= now.getTime()) continue;
    if (!settings.scheduleDays.includes(candidate.getDay())) continue;
    const dayLabel = offset === 0 ? '今天' : offset === 1 ? '明天' : weekdayNames[candidate.getDay()];
    return `${dayLabel} ${pad(hour)}:${pad(minute)}`;
  }
  return '没有可执行的日期';
}

const RUN_STATUS_LABELS: Record<string, string> = {
  idle: '空闲',
  running: '正在执行',
  completed: '上次运行成功',
  cancelled: '上次运行已取消',
  failed: '上次运行失败',
};

const RUN_STATUS_COLORS: Record<string, 'default' | 'success' | 'warning' | 'danger'> = {
  idle: 'default',
  running: 'warning',
  completed: 'success',
  cancelled: 'default',
  failed: 'danger',
};

export default function SimpleSummaryPanel({
  document,
  settings,
  catalog,
  runtime,
  onDescriptionChange,
}: {
  document: AutomationDocument;
  settings: SimpleAutomationSettings;
  catalog: AutomationResourceCatalogView | null;
  runtime: AutomationRuntime | null;
  onDescriptionChange: (description: string) => void;
}) {
  const issues = getSimpleSettingsIssues(settings, catalog);
  const run = runtime?.run;
  const ownRun = run && run.automation_id === document.id && run.status !== 'idle' ? run : null;

  return (
    <div className="space-y-4">
      <Card>
        <Card.Header>
          <div className="flex flex-wrap items-center gap-2">
            <Card.Title>任务摘要</Card.Title>
            <Chip size="sm" variant="soft" color={document.enabled ? 'success' : 'default'}>
              {document.enabled ? '后台已启用' : '尚未启用'}
            </Chip>
            {ownRun && (
              <Chip size="sm" variant="soft" color={RUN_STATUS_COLORS[ownRun.status] || 'default'}>
                {RUN_STATUS_LABELS[ownRun.status] || ownRun.status}
              </Chip>
            )}
          </div>
          <Card.Description>保存前请确认下面的执行计划与壁纸来源</Card.Description>
        </Card.Header>
        <Card.Content className="space-y-3 text-sm">
          <div className="flex items-start gap-2.5">
            <Clock3 size={16} className="mt-0.5 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="font-medium">{describeSimpleTrigger(settings)}</p>
              <p className="mt-0.5 text-xs text-muted">到点后自动选择壁纸并设为桌面壁纸</p>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <Image size={16} className="mt-0.5 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="break-words font-medium">{describeSimpleSource(settings, catalog)}</p>
              <p className="mt-0.5 text-xs text-muted">任务只在你选择的时间或条件下执行</p>
            </div>
          </div>
          <div className="border-t border-border pt-3">
            <div className="flex items-start gap-2.5">
              <CalendarClock size={16} className="mt-0.5 shrink-0 text-muted" />
              <div className="min-w-0">
                <p className="text-xs text-muted">下一次运行</p>
                <p className="mt-0.5 break-words font-medium">{nextRunLabel(settings)}</p>
              </div>
            </div>
          </div>
          {ownRun?.error && (
            <div className="flex items-start gap-2.5 text-danger">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <p className="break-words text-xs">{ownRun.error}</p>
            </div>
          )}
        </Card.Content>
      </Card>

      {issues.length > 0 ? (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>还有 {issues.length} 项需要完善</Alert.Title>
            <Alert.Description>{issues.map((issue) => issue.message).join('；')}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : (
        <Alert status="success">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>配置完整</Alert.Title>
            <Alert.Description>保存后可以立即运行，或在顶部开启“后台启用”。</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      <SimpleTextField
        label="任务备注"
        value={document.description}
        placeholder="可选，用于在列表中识别任务"
        onChange={onDescriptionChange}
        description="仅用于识别，不会影响执行"
      />
    </div>
  );
}
