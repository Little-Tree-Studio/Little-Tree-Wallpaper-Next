import { useEffect, useState, type ImgHTMLAttributes, type SyntheticEvent } from 'react';
import { Button } from '@heroui/react';
import { ImageOff, RotateCw } from 'lucide-react';
import LoadingImage from '@/components/LoadingImage';
import { logError } from '@/lib/log';

type ImageWithFallbackProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError' | 'onLoad'> & {
  src?: string | null;
  alt?: string;
  /** Text shown when the image fails to load. */
  errorText?: string;
  /** Text shown when no source is available. */
  emptyText?: string;
  /** Show an inline retry button in the failure state. Only use outside a parent <button>. */
  retryable?: boolean;
  /** Smaller icon and text for dense thumbnails. */
  compact?: boolean;
  /** Extra classes for the placeholder box, e.g. an aspect ratio when the image has no fixed size. */
  placeholderClassName?: string;
  onLoad?: (event: SyntheticEvent<HTMLImageElement>) => void;
  onError?: (event: SyntheticEvent<HTMLImageElement>) => void;
};

/**
 * Image with a layout-preserving placeholder for missing or broken sources.
 *
 * The placeholder reuses the image `className`, so fixed sizes and rounding are
 * kept and the surrounding card does not collapse when a request fails.
 */
export default function ImageWithFallback({
  src,
  alt,
  className = '',
  placeholderClassName = '',
  errorText = '图片加载失败',
  emptyText = '暂无预览',
  retryable = false,
  compact = false,
  style,
  onLoad,
  onError,
  ...imgProps
}: ImageWithFallbackProps) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setFailed(false);
    setAttempt(0);
  }, [src]);

  if (!src || failed) {
    const label = src ? errorText : emptyText;
    return (
      <div
        role="group"
        aria-label={alt ? `${alt}：${label}` : label}
        style={style}
        className={`flex flex-col items-center justify-center gap-1 overflow-hidden bg-surface-secondary p-2 text-center text-muted ${className} ${placeholderClassName}`.trim()}
      >
        <ImageOff size={compact ? 16 : 22} aria-hidden="true" />
        <span className={`line-clamp-2 max-w-full leading-tight ${compact ? 'text-[10px]' : 'text-xs'}`}>{label}</span>
        {src && retryable && (
          <span className="inline-flex" onClick={(event) => event.stopPropagation()}>
            <Button
              size="sm"
              variant="secondary"
              aria-label={`重试加载${alt || '图片'}`}
              onPress={() => {
                setFailed(false);
                setAttempt((value) => value + 1);
              }}
            >
              <RotateCw size={12} /> 重试
            </Button>
          </span>
        )}
      </div>
    );
  }

  return (
    <LoadingImage
      {...imgProps}
      key={attempt}
      src={src}
      alt={alt}
      className={`bg-surface-secondary ${className}`.trim()}
      onLoad={onLoad}
      onError={(event) => {
        logError('Image failed to load', src);
        setFailed(true);
        onError?.(event);
      }}
    />
  );
}
