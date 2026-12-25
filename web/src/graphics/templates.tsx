import type { ReactNode } from 'react';
import type { Brand, Graphic } from '@bmv/shared';
import './templates.css';

/**
 * The brand graphics as plain HTML and CSS: the intro card, the name title and the logo.
 *
 * They are drawn inside a box with the video's shape and sized in container units (cqw), so the same markup
 * is right at any size: over the preview here, and later rendered to pictures for the export (a page that is
 * the output's width and height, with kit/kit.css and templates.css, one `GraphicsFrame` per graphic, `on` true).
 * Nothing here knows about the editor or the clock.
 */

/** Where the pictures come from. The preview uses the app's own kit; an export page may point elsewhere. */
export interface GraphicAssets { flower: string; logo: string }
export const KIT_ASSETS: GraphicAssets = { flower: '/kit/flower.svg', logo: '/kit/logo.svg' };

const CORNER = { 'top-left': 0, 'top-right': 1, 'bottom-left': 2, 'bottom-right': 3, center: 1 } as const;

export interface GraphicViewProps {
  graphic: Graphic;
  brand?: Brand;
  /** On screen now. Off graphics stay in the page, hidden, so they can ease in and out. */
  on: boolean;
  selected?: boolean;
  /** Comes on without easing in: a graphic that is up on the very first frame (`graphicEasesIn` in shared). */
  instant?: boolean;
  /** When given, the graphic can be clicked on the video. */
  onPick?: (id: string) => void;
  assets?: GraphicAssets;
}

export function GraphicView({ graphic: g, brand, on, selected, instant, onPick, assets = KIT_ASSETS }: GraphicViewProps) {
  const common = {
    'data-graphic': g.id, 'data-kind': g.kind, 'data-on': on, 'data-instant': instant ? '' : undefined, 'data-pick': onPick ? '' : undefined,
    onClick: onPick ? () => onPick(g.id) : undefined,
  };
  const cls = (kind: string) => `ve-g ve-g--${kind}${selected ? ' is-sel' : ''}`;
  if (g.kind === 'intro') {
    return (
      <div className={cls('intro')} {...common}>
        <img className={brand?.logo ? 've-g-own' : undefined} src={brand?.logo ?? assets.logo} alt={brand?.name ?? 'Brandmasters OS'} />
        {g.text && <b>{g.text}</b>}
      </div>
    );
  }
  if (g.kind === 'title') {
    return <div className={cls('title')} {...common}>{g.text}{g.sub && <small>{g.sub}</small>}</div>;
  }
  return (
    <div className={cls('logo')} data-pos={CORNER[g.position ?? 'top-right']} {...common}>
      <img src={brand?.logo ?? assets.flower} alt="" />
    </div>
  );
}

/**
 * The layer the graphics sit in: the size of the video, and the box their sizes are measured from.
 * `shape` ("16:9" | "1:1" | "9:16") is the shape of the picture being made; square and tall draw everything larger (templates.css).
 */
export function GraphicsFrame({ children, shape }: { children: ReactNode; shape?: string }) {
  return <div className="ve-gfx" data-shape={shape}>{children}</div>;
}
