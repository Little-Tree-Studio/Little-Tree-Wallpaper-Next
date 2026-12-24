import { createContext, useContext, useEffect, useId, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { DynamicImageFit, DynamicWidgetInstance } from '@/api/backend';

export interface RefractionBackdrop {
  src: string;
  fit: DynamicImageFit;
}

export interface RefractionDesktop {
  width: number;
  height: number;
}

interface WidgetRefractionContextValue {
  backdrop: RefractionBackdrop | null;
  desktop: RefractionDesktop;
}

export const LIQUID_GLASS_SUPPORTED = typeof navigator !== 'undefined'
  && /Chrome|Chromium|Edg\//i.test(navigator.userAgent);

const EMPTY_DESKTOP: RefractionDesktop = { width: 0, height: 0 };
const WidgetRefractionContext = createContext<WidgetRefractionContextValue>({
  backdrop: null,
  desktop: EMPTY_DESKTOP,
});

export const WidgetRefractionProvider = WidgetRefractionContext.Provider;

export function useWidgetRefraction(): WidgetRefractionContextValue {
  return useContext(WidgetRefractionContext);
}

interface ImageSize {
  width: number;
  height: number;
}

const imageSizeCache = new Map<string, ImageSize>();
const imageSizeRequests = new Map<string, Promise<ImageSize | null>>();

function requestImageSize(src: string): Promise<ImageSize | null> {
  const cached = imageSizeCache.get(src);
  if (cached) return Promise.resolve(cached);
  const pending = imageSizeRequests.get(src);
  if (pending) return pending;
  const request = new Promise<ImageSize | null>((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      const size = { width: image.naturalWidth, height: image.naturalHeight };
      if (size.width > 0 && size.height > 0) imageSizeCache.set(src, size);
      resolve(size.width > 0 && size.height > 0 ? size : null);
    };
    image.onerror = () => resolve(null);
    image.src = src;
  }).finally(() => imageSizeRequests.delete(src));
  imageSizeRequests.set(src, request);
  return request;
}

function useImageSize(src: string | null): ImageSize | null {
  const [size, setSize] = useState<ImageSize | null>(() => (src ? imageSizeCache.get(src) ?? null : null));
  useEffect(() => {
    if (!src) {
      setSize(null);
      return undefined;
    }
    let cancelled = false;
    setSize(imageSizeCache.get(src) ?? null);
    void requestImageSize(src).then((next) => {
      if (!cancelled) setSize(next);
    });
    return () => { cancelled = true; };
  }, [src]);
  return size;
}

interface LensGeometry {
  lensWidth: number;
  lensHeight: number;
  bleed: number;
  radius: number;
  maxShift: number;
  depth: number;
  copyWidth: number;
  copyHeight: number;
}

interface LensMap {
  url: string;
  scale: number;
}

const lensMapCache = new Map<string, LensMap>();

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function roundedRectDistance(
  x: number,
  y: number,
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
  radius: number,
): number {
  const qx = Math.abs(x - centerX) - (halfWidth - radius);
  const qy = Math.abs(y - centerY) - (halfHeight - radius);
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - radius;
}

function createLensMap(geometry: LensGeometry): LensMap {
  const key = [
    Math.round(geometry.copyWidth),
    Math.round(geometry.copyHeight),
    Math.round(geometry.bleed),
    Math.round(geometry.lensWidth),
    Math.round(geometry.lensHeight),
    Math.round(geometry.radius),
    Math.round(geometry.maxShift),
    Math.round(geometry.depth),
  ].join(':');
  const cached = lensMapCache.get(key);
  if (cached) return cached;

  const resolution = Math.min(1, 320 / Math.max(geometry.copyWidth, geometry.copyHeight));
  const mapWidth = Math.max(48, Math.round(geometry.copyWidth * resolution));
  const mapHeight = Math.max(48, Math.round(geometry.copyHeight * resolution));
  const canvas = document.createElement('canvas');
  canvas.width = mapWidth;
  canvas.height = mapHeight;
  const context = canvas.getContext('2d');
  if (!context) {
    const fallback = { url: '', scale: 0 };
    lensMapCache.set(key, fallback);
    return fallback;
  }

  const image = context.createImageData(mapWidth, mapHeight);
  const data = image.data;
  const centerX = geometry.bleed + geometry.lensWidth / 2;
  const centerY = geometry.bleed + geometry.lensHeight / 2;
  const halfWidth = geometry.lensWidth / 2;
  const halfHeight = geometry.lensHeight / 2;
  const scaleX = geometry.copyWidth / mapWidth;
  const scaleY = geometry.copyHeight / mapHeight;
  const epsilon = 0.75;

  for (let mapY = 0; mapY < mapHeight; mapY += 1) {
    const y = (mapY + 0.5) * scaleY;
    for (let mapX = 0; mapX < mapWidth; mapX += 1) {
      const x = (mapX + 0.5) * scaleX;
      const inside = -roundedRectDistance(x, y, centerX, centerY, halfWidth, halfHeight, geometry.radius);
      const index = (mapY * mapWidth + mapX) * 4;
      data[index] = 128;
      data[index + 1] = 128;
      data[index + 2] = 255;
      data[index + 3] = 255;
      if (inside <= 0) continue;

      const window = 1 - smoothstep(0, geometry.depth, inside);
      if (window <= 0) continue;
      let normalX = roundedRectDistance(x + epsilon, y, centerX, centerY, halfWidth, halfHeight, geometry.radius)
        - roundedRectDistance(x - epsilon, y, centerX, centerY, halfWidth, halfHeight, geometry.radius);
      let normalY = roundedRectDistance(x, y + epsilon, centerX, centerY, halfWidth, halfHeight, geometry.radius)
        - roundedRectDistance(x, y - epsilon, centerX, centerY, halfWidth, halfHeight, geometry.radius);
      const length = Math.hypot(normalX, normalY);
      if (length > 1e-6) {
        normalX /= length;
        normalY /= length;
      } else {
        normalX = 0;
        normalY = 0;
      }
      const shift = geometry.maxShift * window;
      const displacementX = -normalX * shift;
      const displacementY = -normalY * shift;
      data[index] = Math.round((displacementX / (2 * geometry.maxShift) + 0.5) * 255);
      data[index + 1] = Math.round((displacementY / (2 * geometry.maxShift) + 0.5) * 255);
    }
  }

  context.putImageData(image, 0, 0);
  const result: LensMap = {
    url: canvas.toDataURL('image/png'),
    scale: geometry.maxShift * 2,
  };
  lensMapCache.set(key, result);
  return result;
}

function computeBackdropBackground(
  natural: ImageSize,
  fit: DynamicImageFit,
  desktop: RefractionDesktop,
  widgetX: number,
  widgetY: number,
  geometry: LensGeometry,
): CSSProperties {
  const originX = widgetX - geometry.bleed;
  const originY = widgetY - geometry.bleed;
  let width = natural.width;
  let height = natural.height;
  let offsetX = 0;
  let offsetY = 0;
  let repeat = 'repeat';
  if (fit === 'repeat') {
    offsetX = (desktop.width - natural.width) / 2;
    offsetY = (desktop.height - natural.height) / 2;
  } else {
    repeat = 'no-repeat';
    let scaleX = 1;
    let scaleY = 1;
    if (fit === 'cover') {
      const scale = Math.max(desktop.width / natural.width, desktop.height / natural.height);
      scaleX = scale;
      scaleY = scale;
    } else if (fit === 'contain') {
      const scale = Math.min(desktop.width / natural.width, desktop.height / natural.height);
      scaleX = scale;
      scaleY = scale;
    } else if (fit === 'fill') {
      scaleX = desktop.width / natural.width;
      scaleY = desktop.height / natural.height;
    } else if (fit === 'scale-down') {
      const scale = Math.min(1, desktop.width / natural.width, desktop.height / natural.height);
      scaleX = scale;
      scaleY = scale;
    }
    width = natural.width * scaleX;
    height = natural.height * scaleY;
    offsetX = (desktop.width - width) / 2;
    offsetY = (desktop.height - height) / 2;
  }

  return {
    left: -geometry.bleed,
    top: -geometry.bleed,
    width: geometry.copyWidth,
    height: geometry.copyHeight,
    backgroundSize: `${width}px ${height}px`,
    backgroundPosition: `${offsetX - originX}px ${offsetY - originY}px`,
    backgroundRepeat: repeat,
  };
}

interface LiquidGlassLens {
  filterId: string;
  mapUrl: string;
  scale: number;
  copyWidth: number;
  copyHeight: number;
  bleed: number;
  copyStyle: CSSProperties;
}

export function useLiquidGlass(widget: DynamicWidgetInstance, textScale: number): LiquidGlassLens | null {
  const { backdrop, desktop } = useWidgetRefraction();
  const enabled = LIQUID_GLASS_SUPPORTED && widget.glass_effect === 'refraction' && Boolean(backdrop) && desktop.width > 0 && desktop.height > 0;
  const natural = useImageSize(enabled && backdrop ? backdrop.src : null);
  const reactId = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const lensWidth = enabled ? (widget.width / 100) * desktop.width : 0;
  const lensHeight = enabled ? (widget.height / 100) * desktop.height : 0;
  const widgetX = enabled ? (widget.x / 100) * desktop.width : 0;
  const widgetY = enabled ? (widget.y / 100) * desktop.height : 0;

  const geometry = useMemo<LensGeometry | null>(() => {
    if (!enabled || lensWidth <= 0 || lensHeight <= 0) return null;
    const minDimension = Math.min(lensWidth, lensHeight);
    const maxShift = clamp(minDimension * 0.09, 6, 26);
    const radius = Math.min(22.4 * textScale, minDimension / 2);
    const bleed = Math.ceil(maxShift + 8);
    return {
      lensWidth,
      lensHeight,
      bleed,
      radius,
      maxShift,
      depth: clamp(minDimension * 0.22, 12, 56),
      copyWidth: lensWidth + bleed * 2,
      copyHeight: lensHeight + bleed * 2,
    };
  }, [enabled, lensWidth, lensHeight, textScale]);

  const lensMap = useMemo(() => (geometry ? createLensMap(geometry) : null), [geometry]);
  const filterId = geometry
    ? `${reactId}-${Math.round(geometry.copyWidth)}x${Math.round(geometry.copyHeight)}-${Math.round(geometry.radius)}-${Math.round(geometry.maxShift)}-lens`
    : `${reactId}-lens`;
  const copyStyle = useMemo<CSSProperties | null>(() => {
    if (!geometry || !natural || !backdrop) return null;
    const background = computeBackdropBackground(natural, backdrop.fit, desktop, widgetX, widgetY, geometry);
    return {
      ...background,
      backgroundImage: `url("${backdrop.src.replace(/"/g, '%22')}")`,
      filter: `url(#${filterId})`,
      WebkitFilter: `url(#${filterId})`,
    };
  }, [backdrop, desktop, filterId, geometry, natural, widgetX, widgetY]);

  if (!geometry || !lensMap || !lensMap.url || !copyStyle) return null;
  return {
    filterId,
    mapUrl: lensMap.url,
    scale: lensMap.scale,
    copyWidth: geometry.copyWidth,
    copyHeight: geometry.copyHeight,
    bleed: geometry.bleed,
    copyStyle,
  };
}

export function LiquidGlassFilter({ lens, blur }: { lens: LiquidGlassLens; blur: boolean }) {
  return (
    <svg aria-hidden="true" focusable="false" className="pointer-events-none absolute size-0">
      <defs>
        <filter
          id={lens.filterId}
          filterUnits="userSpaceOnUse"
          x="0"
          y="0"
          width={lens.copyWidth}
          height={lens.copyHeight}
          colorInterpolationFilters="sRGB"
        >
          {blur && <feGaussianBlur in="SourceGraphic" stdDeviation={0.55} result="soft" />}
          <feImage
            href={lens.mapUrl}
            x="0"
            y="0"
            width={lens.copyWidth}
            height={lens.copyHeight}
            preserveAspectRatio="none"
            result="lens-map"
          />
          <feDisplacementMap
            in={blur ? 'soft' : 'SourceGraphic'}
            in2="lens-map"
            scale={lens.scale}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
