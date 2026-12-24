import { useLayoutEffect, useRef, useState, type ImgHTMLAttributes } from 'react';

type SettledImage = {
  src: string;
  state: 'loaded' | 'error';
  /** True when the browser already had the pixels before first paint. */
  instant: boolean;
};

type LoadingImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  src?: string | null;
};

/**
 * Image that exposes its loading phase to CSS while keeping progressive
 * rendering intact: partial pixels stay visible with a soft blur + sheen, then
 * sharpen when the full image arrives. Cached images settle before first paint.
 */
export default function LoadingImage({
  src,
  className = '',
  decoding = 'async',
  onLoad,
  onError,
  ...imgProps
}: LoadingImageProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [settled, setSettled] = useState<SettledImage | null>(null);

  useLayoutEffect(() => {
    const image = imageRef.current;
    if (!image || !src) return;
    if (image.complete && image.naturalWidth > 0) {
      setSettled((current) => (
        current?.src === src && current.state === 'loaded'
          ? current
          : { src, state: 'loaded', instant: true }
      ));
    }
  }, [src]);

  const resolved = src && settled?.src === src ? settled : null;
  const state = !src ? 'error' : resolved?.state ?? 'loading';
  const reveal = resolved?.state === 'loaded' && !resolved.instant;

  return (
    <img
      {...imgProps}
      ref={imageRef}
      src={src || undefined}
      decoding={decoding}
      className={`image-load${className ? ` ${className}` : ''}`}
      data-image-state={state}
      data-image-reveal={reveal ? 'true' : undefined}
      onLoad={(event) => {
        if (src) {
          setSettled((current) => (
            current?.src === src && current.state === 'loaded'
              ? current
              : { src, state: 'loaded', instant: false }
          ));
        }
        onLoad?.(event);
      }}
      onError={(event) => {
        if (src) setSettled({ src, state: 'error', instant: false });
        onError?.(event);
      }}
    />
  );
}
