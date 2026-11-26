// Canvas board renderer: themes, cached tile sprites, reveal animation, cursors, effects, mini boards.
import { CELL } from '../shared/constants';
import { fx } from './fx';
import type { ClientBoard } from './state';

const FONT = '"Rubik", system-ui, sans-serif';

export type ThemeId = 'night' | 'classic' | 'mono';

export interface Theme {
  frame: string;
  hidden: string;
  hiddenHi: string;
  hiddenLight: string;
  hiddenDark: string;
  open: string;
  openLine: string;
  nums: string[];
  mine: string;
  mineHi: string;
  boom: string;
  pole: string;
  /** true = sharp classic bevels, false = rounded chunky tiles (or flat ones, see `flat`) */
  bevel: boolean;
  /** Flat outlined tiles, no glow. */
  flat: boolean;
  font: string;
  miniHidden: string;
  miniOpen: string;
}

export const THEMES: Record<ThemeId, Theme> = {
  night: {
    frame: '#0b0f1c', hidden: '#3b4b78', hiddenHi: '#4b5f96', hiddenLight: '#6377b0', hiddenDark: '#232d4d',
    open: '#151b2e', openLine: '#1e263f',
    nums: ['', '#5fb4ff', '#5ee38f', '#ff6b7a', '#c592ff', '#ffab4d', '#3fe0d0', '#f4f4f5', '#9aa3b8'],
    mine: '#e8ecf7', mineHi: '#ffffff', boom: '#c62f3c', pole: '#d9def0', bevel: false, flat: false, font: FONT, miniHidden: '#3b4b78', miniOpen: '#151b2e',
  },
  classic: {
    frame: '#808080', hidden: '#c0c0c0', hiddenHi: '#d0d0d0', hiddenLight: '#ffffff', hiddenDark: '#808080',
    open: '#c0c0c0', openLine: '#8a8a8a',
    nums: ['', '#0000ff', '#008000', '#ff0000', '#000080', '#800000', '#008080', '#000000', '#808080'],
    mine: '#000000', mineHi: '#ffffff', boom: '#ff0000', pole: '#000000', bevel: true, flat: false, font: FONT, miniHidden: '#a8a8a8', miniOpen: '#dcdcdc',
  },
  mono: {
    frame: '#000000', hidden: '#1f1f1f', hiddenHi: '#2a2a2a', hiddenLight: '#383838', hiddenDark: '#0a0a0a',
    open: '#000000', openLine: '#141414',
    nums: ['', '#52a8ff', '#3dd68c', '#ff6166', '#bf7af0', '#ffb224', '#3ee0d0', '#ededed', '#a1a1a1'],
    mine: '#ededed', mineHi: '#ffffff', boom: '#e5484d', pole: '#ededed', bevel: false, flat: true, font: '"Geist", system-ui, sans-serif',
    miniHidden: '#262626', miniOpen: '#000000',
  },
};


function mk(s: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = s;
  return [c, c.getContext('2d')!];
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function drawHidden(s: number, t: Theme, hover: boolean): HTMLCanvasElement {
  const [c, g] = mk(s);
  if (t.bevel) {
    const b = Math.max(1, Math.round(s * 0.11));
    g.fillStyle = hover ? t.hiddenHi : t.hidden;
    g.fillRect(0, 0, s, s);
    g.fillStyle = t.hiddenLight;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(s, 0); g.lineTo(s - b, b); g.lineTo(b, b); g.lineTo(b, s - b); g.lineTo(0, s); g.fill();
    g.fillStyle = t.hiddenDark;
    g.beginPath(); g.moveTo(s, s); g.lineTo(0, s); g.lineTo(b, s - b); g.lineTo(s - b, s - b); g.lineTo(s - b, b); g.lineTo(s, 0); g.fill();
    return c;
  }
  if (t.flat) {
    const pad = Math.max(1, Math.round(s * 0.06)), lw = Math.max(1, Math.round(s / 32));
    g.fillStyle = t.open;
    g.fillRect(0, 0, s, s);
    roundRect(g, pad + lw / 2, pad + lw / 2, s - pad * 2 - lw, s - pad * 2 - lw, s * 0.14);
    g.fillStyle = hover ? t.hiddenHi : t.hidden;
    g.fill();
    g.strokeStyle = hover ? '#555555' : t.hiddenLight;
    g.lineWidth = lw;
    g.stroke();
    return c;
  }
  const pad = Math.max(1, s * 0.05), r = s * 0.2, lip = Math.max(1, Math.round(s * 0.09));
  g.fillStyle = t.open;
  g.fillRect(0, 0, s, s);
  g.fillStyle = t.hiddenDark;
  roundRect(g, pad, pad, s - pad * 2, s - pad * 2, r);
  g.fill();
  const grad = g.createLinearGradient(0, pad, 0, s - pad - lip);
  grad.addColorStop(0, hover ? t.hiddenLight : t.hiddenHi);
  grad.addColorStop(1, hover ? t.hiddenHi : t.hidden);
  g.fillStyle = grad;
  roundRect(g, pad, pad, s - pad * 2, s - pad * 2 - lip, r);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.12)';
  roundRect(g, pad + s * 0.12, pad + s * 0.08, s - pad * 2 - s * 0.24, s * 0.1, s * 0.05);
  g.fill();
  return c;
}

function drawOpen(s: number, t: Theme): HTMLCanvasElement {
  const [c, g] = mk(s);
  g.fillStyle = t.open;
  g.fillRect(0, 0, s, s);
  g.fillStyle = t.openLine;
  const l = Math.max(1, Math.round(s / 28));
  if (t.bevel) {
    g.fillRect(0, 0, s, l);
    g.fillRect(0, 0, l, s);
  } else {
    g.fillRect(s - l, 0, l, s);
    g.fillRect(0, s - l, s, l);
  }
  return c;
}

function drawNumber(s: number, t: Theme, n: number): HTMLCanvasElement {
  const [c, g] = mk(s);
  g.font = `${t.bevel ? 800 : t.flat ? 600 : 700} ${Math.round(s * (t.flat ? 0.56 : 0.64))}px ${t.font}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (!t.bevel && !t.flat) {
    g.shadowColor = t.nums[n];
    g.shadowBlur = s * 0.18;
  }
  g.fillStyle = t.nums[n];
  g.fillText(String(n), s / 2, s / 2 + s * 0.04);
  return c;
}

function drawMine(s: number, t: Theme, wrong = false): HTMLCanvasElement {
  const [c, g] = mk(s);
  const cx = s / 2, cy = s / 2, r = s * 0.23;
  g.strokeStyle = t.mine;
  g.lineWidth = Math.max(1, s * 0.07);
  g.lineCap = 'round';
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 4;
    const dx = Math.cos(a) * r * 1.55, dy = Math.sin(a) * r * 1.55;
    g.beginPath(); g.moveTo(cx - dx, cy - dy); g.lineTo(cx + dx, cy + dy); g.stroke();
  }
  g.fillStyle = t.mine;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.fillStyle = t.bevel ? t.mineHi : 'rgba(10,14,28,0.55)';
  g.beginPath(); g.arc(cx - r * 0.35, cy - r * 0.35, r * 0.3, 0, Math.PI * 2); g.fill();
  if (wrong) {
    g.strokeStyle = '#ff2b2b';
    g.lineWidth = Math.max(2, s * 0.09);
    g.beginPath(); g.moveTo(s * 0.2, s * 0.2); g.lineTo(s * 0.8, s * 0.8); g.moveTo(s * 0.8, s * 0.2); g.lineTo(s * 0.2, s * 0.8); g.stroke();
  }
  return c;
}

function drawFlag(s: number, t: Theme, color: string): HTMLCanvasElement {
  const [c, g] = mk(s);
  const px = s * 0.56;
  g.fillStyle = t.pole;
  g.fillRect(px - s * 0.035, s * 0.18, s * 0.07, s * 0.56);
  g.fillRect(s * 0.3, s * 0.72, s * 0.44, s * 0.08);
  g.fillRect(s * 0.38, s * 0.66, s * 0.28, s * 0.07);
  g.fillStyle = color;
  g.beginPath(); g.moveTo(px + s * 0.03, s * 0.16); g.lineTo(s * 0.18, s * 0.33); g.lineTo(px + s * 0.03, s * 0.5); g.closePath(); g.fill();
  if (!t.bevel) {
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = Math.max(1, s * 0.03);
    g.stroke();
  }
  return c;
}

export interface Look {
  name: string;
  color: string;
  dx: number;
  dy: number;
}

export interface DrawOpts {
  theme: Theme;
  w: number;
  h: number;
  /** Tint opened cells with the opener's color. */
  tint: boolean;
  colorOf: (id: number) => string;
  hover: number;
  /** Hidden cells drawn as pressed (mouse down / chord preview). */
  pressed: number[];
  cursors: Look[];
  /** Pulsing marker on this cell, -1 for none. */
  marker: number;
  /** Hide the hover highlight (can't act). */
  readonly: boolean;
}

export class BoardCanvas {
  readonly ctx: CanvasRenderingContext2D;
  dpr = 1;
  /** Device-pixel size of the canvas. */
  W = 0;
  H = 0;
  /** Device-pixel cell size (integer) and board origin. */
  cs = 28;
  ox = 0;
  oy = 0;
  /** User panned/zoomed; stop auto-fitting. */
  manual = false;
  private tiles = new Map<string, HTMLCanvasElement>();
  private tileKey = '';
  private theme: Theme = THEMES.night;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize(): boolean {
    const dpr = window.devicePixelRatio || 1;
    const r = this.canvas.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (W === this.W && H === this.H && dpr === this.dpr) return false;
    this.dpr = dpr;
    this.W = this.canvas.width = W;
    this.H = this.canvas.height = H;
    return true;
  }

  /** Fit the board on screen, leaving `top` CSS px free for the HUD. */
  /** Never fit cells smaller than this (CSS px); bigger boards then need panning. */
  minCell = 8;

  fit(w: number, h: number, top = 104): void {
    const pad = 12 * this.dpr, t = top * this.dpr;
    const cs = Math.floor(Math.min((this.W - pad * 2) / w, (this.H - pad - t) / h, 44 * this.dpr));
    this.cs = Math.max(Math.round(this.minCell * this.dpr), cs);
    this.ox = Math.round((this.W - w * this.cs) / 2);
    this.oy = Math.round(Math.max(t, (this.H - h * this.cs) / 2));
    if (this.oy + h * this.cs > this.H) this.oy = Math.round(Math.min(t, (this.H - h * this.cs) / 2));
    this.manual = false;
  }

  /** Zoom around a CSS-pixel point. */
  zoomAt(px: number, py: number, factor: number, w: number, h: number): void {
    const x = px * this.dpr, y = py * this.dpr;
    const cs = Math.round(Math.max(8 * this.dpr, Math.min(96 * this.dpr, this.cs * factor)));
    if (cs === this.cs) return;
    const bx = (x - this.ox) / this.cs, by = (y - this.oy) / this.cs;
    this.cs = cs;
    this.ox = Math.round(x - bx * cs);
    this.oy = Math.round(y - by * cs);
    this.manual = true;
    this.clamp(w, h);
  }

  pan(dx: number, dy: number, w: number, h: number): void {
    this.ox += Math.round(dx * this.dpr);
    this.oy += Math.round(dy * this.dpr);
    this.manual = true;
    this.clamp(w, h);
  }

  /** Keep at least a few cells of the board on screen. */
  private clamp(w: number, h: number): void {
    const m = this.cs * 2;
    this.ox = Math.min(this.W - m, Math.max(m - w * this.cs, this.ox));
    this.oy = Math.min(this.H - m, Math.max(m - h * this.cs, this.oy));
  }

  /** Cell index under a CSS-pixel point, or -1. */
  cellAt(px: number, py: number, w: number, h: number): number {
    const x = Math.floor((px * this.dpr - this.ox) / this.cs), y = Math.floor((py * this.dpr - this.oy) / this.cs);
    return x >= 0 && y >= 0 && x < w && y < h ? y * w + x : -1;
  }

  /** CSS-pixel center of a cell. */
  toScreen(x: number, y: number): [number, number] {
    return [(this.ox + (x + 0.5) * this.cs) / this.dpr, (this.oy + (y + 0.5) * this.cs) / this.dpr];
  }

  private tile(key: string, make: () => HTMLCanvasElement): HTMLCanvasElement {
    let t = this.tiles.get(key);
    if (!t) this.tiles.set(key, (t = make()));
    return t;
  }

  invalidate(): void {
    this.tiles.clear();
    this.tileKey = '';
  }

  draw(now: number, b: ClientBoard | null, o: DrawOpts): void {
    const g = this.ctx, s = this.cs, t = o.theme;
    const key = `${s}|${t.hidden}`;
    if (key !== this.tileKey || t !== this.theme) {
      this.tiles.clear();
      this.tileKey = key;
      this.theme = t;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.W, this.H);
    if (!b) return;
    const sh = fx.shake;
    const shx = sh ? (Math.random() - 0.5) * sh * this.dpr : 0, shy = sh ? (Math.random() - 0.5) * sh * this.dpr : 0;
    g.translate(Math.round(shx), Math.round(shy));
    const { w, h } = o;
    const ox = this.ox, oy = this.oy;
    // frame
    const fr = Math.max(3, Math.round(s * 0.18));
    g.fillStyle = t.frame;
    if (t.bevel) g.fillRect(ox - fr, oy - fr, w * s + fr * 2, h * s + fr * 2);
    else {
      roundRect(g, ox - fr, oy - fr, w * s + fr * 2, h * s + fr * 2, fr * 1.5);
      g.fill();
      if (t.flat) {
        g.strokeStyle = t.hiddenLight;
        g.lineWidth = Math.max(1, Math.round(this.dpr));
        g.stroke();
      }
    }
    const hidden = this.tile('h', () => drawHidden(s, t, false));
    const hiddenHover = this.tile('hh', () => drawHidden(s, t, true));
    const open = this.tile('o', () => drawOpen(s, t));
    const x0 = Math.max(0, Math.floor(-ox / s)), y0 = Math.max(0, Math.floor(-oy / s));
    const x1 = Math.min(w, Math.ceil((this.W - ox) / s)), y1 = Math.min(h, Math.ceil((this.H - oy) / s));
    const pressed = new Set(o.pressed);
    g.imageSmoothingEnabled = true;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x, v = b.cells[i];
      const px = ox + x * s, py = oy + y * s;
      if (v === CELL.HIDDEN) {
        if (pressed.has(i) && !b.flags.has(i)) {
          g.drawImage(open, px, py);
          continue;
        }
        g.drawImage(i === o.hover && !o.readonly ? hiddenHover : hidden, px, py);
        const f = b.flags.get(i);
        if (f !== undefined) {
          const c = o.colorOf(f);
          g.drawImage(this.tile(`f${c}`, () => drawFlag(s, t, c)), px, py);
        }
        continue;
      }
      const a0 = b.anim[i];
      const k = a0 ? (now - a0) / 160 : 1;
      if (k < 0) {
        g.drawImage(hidden, px, py);
        continue;
      }
      if (v === CELL.BOOM) {
        g.fillStyle = t.boom;
        g.fillRect(px, py, s, s);
      } else g.drawImage(open, px, py);
      if (o.tint && b.by[i] >= 0 && v <= 8) {
        g.globalAlpha = 0.2;
        g.fillStyle = o.colorOf(b.by[i]);
        g.fillRect(px, py, s, s);
        g.globalAlpha = 1;
      }
      if (v >= 1 && v <= 8) g.drawImage(this.tile(`n${v}`, () => drawNumber(s, t, v)), px, py);
      else if (v === CELL.BOOM || v === CELL.MINE) g.drawImage(this.tile('m', () => drawMine(s, t)), px, py);
      else if (v === CELL.WRONG_FLAG) g.drawImage(this.tile('mx', () => drawMine(s, t, true)), px, py);
      if (k < 1) {
        // the covering tile shrinks away
        const sc = 1 - k;
        g.globalAlpha = sc;
        const d = (s * (1 - sc)) / 2;
        g.drawImage(hidden, px + d, py + d, s * sc, s * sc);
        g.globalAlpha = 1;
      }
    }
    // pulsing start marker
    if (o.marker >= 0) {
      const mx = ox + ((o.marker % w) + 0.5) * s, my = oy + (Math.floor(o.marker / w) + 0.5) * s;
      const p = (now / 600) % 1;
      g.strokeStyle = `rgba(255,211,77,${1 - p})`;
      g.lineWidth = Math.max(2, s * 0.08);
      g.beginPath(); g.arc(mx, my, s * (0.4 + p * 1.2), 0, Math.PI * 2); g.stroke();
    }
    this.drawCursors(o.cursors);
    this.drawFx(now);
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  private drawCursors(cs: Look[]): void {
    const g = this.ctx, s = this.cs, d = this.dpr;
    for (const c of cs) {
      const x = this.ox + c.dx * s, y = this.oy + c.dy * s;
      g.strokeStyle = c.color;
      g.lineWidth = Math.max(2, s * 0.08);
      roundRect(g, x + 1, y + 1, s - 2, s - 2, s * 0.18);
      g.stroke();
      // arrow
      const ax = x + s * 0.7, ay = y + s * 0.7, a = 13 * d;
      g.fillStyle = c.color;
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = 1.5 * d;
      g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax, ay + a); g.lineTo(ax + a * 0.3, ay + a * 0.72); g.lineTo(ax + a * 0.72, ay + a * 0.72); g.closePath();
      g.fill(); g.stroke();
      g.font = `600 ${11 * d}px ${FONT}`;
      const tw = g.measureText(c.name).width;
      const lx = ax + a * 0.5, ly = ay + a + 2 * d;
      g.fillStyle = c.color;
      roundRect(g, lx, ly, tw + 10 * d, 16 * d, 5 * d);
      g.fill();
      g.fillStyle = '#0b0f1c';
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.fillText(c.name, lx + 5 * d, ly + 8.5 * d);
    }
  }

  private drawFx(now: number): void {
    const g = this.ctx, s = this.cs, d = this.dpr;
    const X = (x: number) => this.ox + x * s, Y = (y: number) => this.oy + y * s;
    for (const r of fx.rings) {
      const k = (now - r.t0) / r.dur;
      g.strokeStyle = r.color;
      g.globalAlpha = Math.max(0, 1 - k);
      g.lineWidth = Math.max(2, s * 0.1) * (1 - k * 0.5);
      g.beginPath(); g.arc(X(r.x), Y(r.y), s * (0.3 + k * r.size), 0, Math.PI * 2); g.stroke();
    }
    for (const p of fx.parts) {
      g.globalAlpha = Math.max(0, 1 - p.life / p.max);
      g.fillStyle = p.color;
      const z = Math.max(1.5 * d, p.size * s);
      g.fillRect(X(p.x) - z / 2, Y(p.y) - z / 2, z, z);
    }
    g.globalAlpha = 1;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const t of fx.texts) {
      const k = (now - t.t0) / 1100;
      g.globalAlpha = Math.min(1, 2 - k * 2);
      g.font = `800 ${Math.max(13 * d, s * 0.55)}px ${FONT}`;
      g.lineWidth = 3 * d;
      g.strokeStyle = 'rgba(0,0,0,0.7)';
      const ty = Y(t.y) - k * s * 1.3;
      g.strokeText(t.text, X(t.x), ty);
      g.fillStyle = t.color;
      g.fillText(t.text, X(t.x), ty);
    }
    g.globalAlpha = 1;
  }

  /** Screen-space confetti on top of everything. */
  drawConfetti(): void {
    if (!fx.confetti.length) return;
    const g = this.ctx, d = this.dpr;
    for (const p of fx.confetti) {
      g.save();
      g.translate(p.x * d, p.y * d);
      g.rotate(p.life * p.spin);
      g.globalAlpha = Math.min(1, (p.max - p.life) * 2);
      g.fillStyle = p.color;
      g.fillRect((-p.size / 2) * d, (-p.size / 4) * d, p.size * d, (p.size / 2) * d);
      g.restore();
    }
  }
}

/** Small overview of a board (race sidebar). One color per cell, no text. */
export function drawMini(c: HTMLCanvasElement, b: ClientBoard, w: number, h: number, t: Theme, flagColor: string): void {
  const dpr = window.devicePixelRatio || 1;
  const r = c.getBoundingClientRect();
  const cs = Math.max(1, Math.floor(Math.min((r.width * dpr) / w, (r.height * dpr) / h)));
  if (c.width !== w * cs || c.height !== h * cs) {
    c.width = w * cs;
    c.height = h * cs;
  }
  const g = c.getContext('2d')!;
  for (let i = 0; i < b.cells.length; i++) {
    const v = b.cells[i];
    g.fillStyle = v === CELL.HIDDEN ? (b.flags.has(i) ? flagColor : t.miniHidden)
      : v === CELL.BOOM ? t.boom : v === CELL.MINE || v === CELL.WRONG_FLAG ? t.mine : v === 0 ? t.miniOpen : t.nums[v];
    if (v > 0 && v <= 8) g.globalAlpha = 0.55;
    g.fillRect((i % w) * cs, Math.floor(i / w) * cs, cs, cs);
    g.globalAlpha = 1;
  }
}
