import { Button, Card, Description } from '@heroui/react';
import { Clock3, MonitorUp, RefreshCw } from 'lucide-react';
import type { SimpleAutomationSettings } from '../types';
import { describeSimpleTrigger } from '../types';
import { SimpleNumberField, SimpleOptionButton, SimpleSelectField, SimpleTextField, SimpleWeekdayPicker } from './SimpleControls';

const TRIGGERS = [
  { id: 'interval', label: '按间隔轮换', description: '每隔一段时间自动更换', icon: RefreshCw },
  { id: 'schedule', label: '定时更换', description: '在每周选定的日期执行', icon: Clock3 },
  { id: 'startup', label: '启动时更换', description: '打开小树壁纸后执行一次', icon: MonitorUp },
] as const;

const INTERVAL_PRESETS: Array<{ label: string; interval: number; intervalUnit: SimpleAutomationSettings['intervalUnit'] }> = [
  { label: '15 分钟', interval: 15, intervalUnit: 'minutes' },
  { label: '30 分钟', interval: 30, intervalUnit: 'minutes' },
  { label: '1 小时', interval: 1, intervalUnit: 'hours' },
  { label: '6 小时', interval: 6, intervalUnit: 'hours' },
  { label: '1 天', interval: 1, intervalUnit: 'days' },
];

export default function SimpleTriggerFields({
  settings,
  onChange,
}: {
  settings: SimpleAutomationSettings;
  onChange: (patch: Partial<SimpleAutomationSettings>) => void;
}) {
  return (
    <Card>
      <Card.Header>
        <div className="flex items-center gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-soft-foreground">1</span>
          <div>
            <Card.Title>什么时候更换壁纸？</Card.Title>
            <Card.Description>选择最符合使用习惯的执行时机</Card.Description>
          </div>
        </div>
      </Card.Header>
      <Card.Content className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2">
          {TRIGGERS.map(({ id, label, description, icon }) => (
            <SimpleOptionButton
              key={id}
              selected={settings.trigger === id}
              icon={icon}
              title={label}
              description={description}
              onPress={() => onChange({ trigger: id })}
            />
          ))}
        </div>

        <div className="space-y-4 rounded-xl bg-surface-secondary p-4">
          {settings.trigger === 'interval' && (
            <>
              <div className="flex flex-wrap items-start gap-3">
                <SimpleNumberField
                  className="w-32"
                  label="间隔"
                  min={1}
                  value={settings.interval}
                  onChange={(interval) => onChange({ interval })}
                />
                <SimpleSelectField
                  className="w-32"
                  label="单位"
                  value={settings.intervalUnit}
                  onChange={(intervalUnit) => onChange({ intervalUnit: intervalUnit as SimpleAutomationSettings['intervalUnit'] })}
                  options={[
                    { id: 'minutes', label: '分钟' },
                    { id: 'hours', label: '小时' },
                    { id: 'days', label: '天' },
                  ]}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {INTERVAL_PRESETS.map((preset) => {
                  const selected = settings.interval === preset.interval && settings.intervalUnit === preset.intervalUnit;
                  return (
                    <Button
                      key={preset.label}
                      size="sm"
                      variant={selected ? 'secondary' : 'ghost'}
                      aria-pressed={selected}
                      onPress={() => onChange({ interval: preset.interval, intervalUnit: preset.intervalUnit })}
                    >
                      {preset.label}
                    </Button>
                  );
                })}
              </div>
              <Description>开启任务后会先执行一次，之后在应用运行期间{describeSimpleTrigger(settings)}自动更换。</Description>
            </>
          )}

          {settings.trigger === 'schedule' && (
            <>
              <div className="flex flex-wrap items-start gap-3">
                <SimpleTextField
                  className="w-44"
                  label="执行时间"
                  type="time"
                  value={settings.scheduleTime}
                  onChange={(scheduleTime) => onChange({ scheduleTime })}
                  description="使用系统本地时间"
                />
              </div>
              <SimpleWeekdayPicker
                value={settings.scheduleDays}
                onChange={(scheduleDays) => onChange({ scheduleDays })}
              />
              <Description>当前计划：{describeSimpleTrigger(settings)}。应用未运行时不会补执行。</Description>
            </>
          )}

          {settings.trigger === 'startup' && (
            <Description>每次启动小树壁纸（包括开机自启）后立即执行一次；在运行中开启此任务后，需要下次启动才会触发。</Description>
          )}
        </div>
      </Card.Content>
    </Card>
  );
}
