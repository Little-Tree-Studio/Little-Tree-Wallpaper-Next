import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Spinner } from '@heroui/react';
import { RefreshCw } from 'lucide-react';
import WidgetEditor from '@/components/WidgetEditor/WidgetEditor';
import { getDisplayResolutions, getDynamicWallpaperScene } from '@/api/backend';
import type { DisplayResolution, DynamicWallpaperScene } from '@/api/backend';

export default function DynamicWidgetEditor() {
  const [scene, setScene] = useState<DynamicWallpaperScene | null>(null);
  const [displays, setDisplays] = useState<DisplayResolution[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [loadedScene, loadedDisplays] = await Promise.all([
        getDynamicWallpaperScene(true),
        getDisplayResolutions().catch(() => [] as DisplayResolution[]),
      ]);
      setScene(loadedScene);
      setDisplays(loadedDisplays);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !scene) {
    return (
      <div className="flex size-full items-center justify-center bg-background">
        <Spinner />
      </div>
    );
  }

  if (error || !scene) {
    return (
      <div className="flex size-full items-center justify-center bg-background p-6">
        <Alert status="danger" className="max-w-md">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>无法打开布局编辑器</Alert.Title>
            <Alert.Description>{error ?? '场景数据为空'}</Alert.Description>
            <Button className="mt-3" variant="secondary" onPress={() => void load()} isPending={loading}>
              <RefreshCw size={15} />重试
            </Button>
          </Alert.Content>
        </Alert>
      </div>
    );
  }

  return <WidgetEditor initialScene={scene} displays={displays} />;
}
