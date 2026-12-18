import app from 'flarum/forum/app';
import Component from 'flarum/common/Component';
import Button from 'flarum/common/components/Button';
import classList from 'flarum/common/utils/classList';
import type Mithril from 'mithril';
import { petState, t, ui } from '../utils/store';
import PetShell, { loadPet, petChunk, whenIdle } from './PetShell';

const PHONE = '(max-width: 767.98px)';

/** Whether the sidebar card is on the page and actually showing (phones and some themes hide it). */
function sidebarCardShowing(): boolean {
  const card = document.querySelector('.item-forumPetCard');
  return !!card && card.getBoundingClientRect().width > 0;
}

/**
 * Banners that come and go (cookie consent, alerts). The pet does not stand on
 * them; it stays out of their way while one covers its corner, so it never
 * sits over their buttons.
 */
const PASSING = '.AlertManager, .CookieBanner, [class*="cookie" i]';

/**
 * Where the pet must stand to clear whatever fixed sits in its corner: a
 * bottom tab bar, a minimized bar, a pinned Save bar, another extension's
 * button. Checks the pet's column from its resting spot, steps above what it
 * finds and checks again (a button on a tab bar). A fixed thing taller than
 * half the screen (a drawer, a modal's backdrop) is not a bar: ignored.
 */
export function lift(root: Element, button: Element, base: number): { bottom: number; covered: boolean } {
  const box = button.getBoundingClientRect();
  const h = window.innerHeight;
  const x = box.left + box.width / 2;
  const seen = new Map<Element, Element | null>();
  // One computed-style read per element per pass: hits share their ancestors.
  const fixedOf = (el: Element | null): Element | null => {
    const chain: Element[] = [];
    let found: Element | null = null;
    for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (seen.has(el)) {
        found = seen.get(el)!;
        break;
      }
      chain.push(el);
      if (getComputedStyle(el).position === 'fixed') {
        found = el;
        break;
      }
    }
    for (const c of chain) seen.set(c, found);
    return found;
  };
  let bottom = base;
  let covered = false;
  for (let i = 0; i < 4; i++) {
    let top = Infinity;
    for (const y of [h - bottom - box.height / 2, h - bottom - 4, h - bottom - box.height + 4]) {
      for (const hit of document.elementsFromPoint(x, y)) {
        if (root.contains(hit)) continue;
        const fixed = fixedOf(hit);
        if (!fixed || root.contains(fixed)) continue;
        if (fixed.matches(PASSING) || fixed.closest(PASSING)) {
          covered = true;
          continue;
        }
        const r = fixed.getBoundingClientRect();
        if (r.height > h / 2 || r.width === 0) continue;
        top = Math.min(top, r.top);
      }
    }
    if (top === Infinity) break;
    bottom = h - top + 8;
  }
  return { bottom: bottom > base ? bottom : 0, covered };
}

/**
 * A small pet in the bottom-left corner that opens its card, wherever the
 * sidebar card isn't showing: phones, pages without the sidebar, themes
 * that hide it. It steps aside for the composer and on the pet's own page.
 */
export default class Corner extends Component {
  open = false;
  query = window.matchMedia(PHONE);
  dom: HTMLElement | null = null;
  /** The resting spot (CSS bottom, px) for the current element and window size. */
  base = 0;
  baseFor = '';
  frame = 0;
  settle = 0;
  timers: number[] = [];
  resized: ResizeObserver | null = null;
  redraw = () => m.redraw();
  closeOnEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.open) {
      this.open = false;
      m.redraw();
    }
  };
  /**
   * Bars appear late: a pinned bar turns fixed while scrolling, a "your rank"
   * bar after its data loads, Mobile Tab after its own boot. So the pet looks
   * again, at most once a frame, on scroll, resize, layout changes and redraws.
   */
  schedule = () => {
    // Plus one look after things settle: a bar that pins or unpins on this same scroll
    // may only change in its own frame, after ours.
    clearTimeout(this.settle);
    this.settle = window.setTimeout(this.measure, 150);
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.measure();
    });
  };

  oncreate(vnode: Mithril.VnodeDOM<any, this>) {
    super.oncreate(vnode);
    this.query.addEventListener?.('change', this.redraw);
    document.addEventListener('keydown', this.closeOnEscape);
    window.addEventListener('resize', this.schedule, { passive: true });
    window.addEventListener('scroll', this.schedule, { passive: true, capture: true });
    if (typeof ResizeObserver !== 'undefined') {
      this.resized = new ResizeObserver(this.schedule);
      this.resized.observe(document.body);
    }
    this.track(vnode.dom);
    whenIdle(loadPet, 2500);
  }

  onupdate(vnode: Mithril.VnodeDOM<any, this>) {
    super.onupdate(vnode);
    this.track(vnode.dom);
  }

  /** Measure now and again once the page's own fixed bits have had a moment to appear. */
  track(dom: Element | null) {
    const fresh = dom !== this.dom;
    this.dom = dom as HTMLElement | null;
    this.schedule();
    if (fresh && dom) {
      this.timers.forEach(clearTimeout);
      this.timers = [600, 2000].map((ms) => window.setTimeout(this.schedule, ms));
    }
  }

  measure = () => {
    const dom = this.dom;
    const button = dom?.querySelector('.PetCorner-button');
    if (!dom || !button || !dom.isConnected) return;
    const key = `${window.innerWidth}x${window.innerHeight}`;
    if (this.baseFor !== key) {
      // Read the resting spot from the stylesheet (it changes with the width).
      // No transition while reading, or the box is still where it was.
      const set = dom.style.bottom;
      dom.style.transition = 'none';
      dom.style.bottom = '';
      this.base = window.innerHeight - button.getBoundingClientRect().bottom;
      dom.style.bottom = set;
      dom.style.transition = '';
      this.baseFor = key;
    }
    // Set straight on the element, outside the view: a redraw for every scroll would be waste.
    const { bottom, covered } = lift(dom, button, this.base);
    const want = bottom ? `${bottom}px` : '';
    if (dom.style.bottom !== want) {
      dom.style.bottom = want;
      // The open card's height leaves room for however high the pet stands.
      dom.style.setProperty('--pet-bottom', `${bottom || this.base}px`);
    }
    dom.classList.toggle('PetCorner--covered', covered && !this.open);
  };

  onremove(vnode: Mithril.VnodeDOM<any, this>) {
    super.onremove(vnode);
    this.query.removeEventListener?.('change', this.redraw);
    window.removeEventListener('resize', this.schedule);
    window.removeEventListener('scroll', this.schedule, { capture: true });
    document.removeEventListener('keydown', this.closeOnEscape);
    this.resized?.disconnect();
    this.timers.forEach(clearTimeout);
    clearTimeout(this.settle);
    cancelAnimationFrame(this.frame);
  }

  view() {
    const s = petState();
    if (!s) return null;

    // The app's root redraws before this one, so the sidebar is already drawn.
    const hidden = (ui.sidebar && sidebarCardShowing()) || app.composer.position !== 'hidden' || app.current.get('routeName') === 'forumPet';

    if (hidden) {
      this.open = false;
      return null;
    }

    const chunk = petChunk();
    const waiting = s.mine && (!s.mine.feed || !s.mine.play);

    return (
      <div className={classList('PetCorner', this.open && 'PetCorner--open')}>
        {this.open ? (
          <div className="PetCorner-pop" role="dialog" aria-label={s.name}>
            <Button
              className="Button Button--icon Button--link PetCorner-close"
              icon="fas fa-times"
              aria-label={t('corner.close')}
              onclick={() => (this.open = false)}
            />
            <PetShell variant="corner" />
          </div>
        ) : null}
        <button
          type="button"
          className="PetCorner-button"
          aria-expanded={this.open ? 'true' : 'false'}
          aria-label={t('corner.open', { pet: s.name })}
          onclick={() => {
            this.open = !this.open;
            loadPet();
          }}
        >
          {chunk ? chunk.mini() : <i className="fas fa-paw" aria-hidden="true" />}
          {waiting && !this.open ? <span className="PetCorner-dot" aria-hidden="true" /> : null}
        </button>
      </div>
    );
  }
}
