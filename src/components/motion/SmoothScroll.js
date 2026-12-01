import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

export const prefersReducedMotion = () => typeof window !== 'undefined'
  && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

let lenis = null;
export const getLenis = () => lenis;

// Scroll containers keep their own native scrolling (modals, tables, PDF viewers, form fields).
const NATIVE_SCROLL = '.modal-overlay, .paper-modal-overlay, .table-scroll, .dash-tabs, .admin-nav, .form-stepper, textarea, select, [data-lenis-prevent]';

// Public-page blocks that fade up as they scroll into view. Dashboards stay still: they are work tools.
const REVEAL = [
  '.page-banner .journal-container > *',
  '.section-heading',
  '.article-card',
  '.board-card',
  '.fact',
  '.about-copy',
  '.scope-panel',
  '.callout-inner',
  '.indexing-strip',
  '.issue-card',
  '.volume-toggle',
  '.special-issue-head',
  '.current-issue',
  '.page-card',
  '.contact-card',
  '.indexing-item',
  '.page-body > .journal-container > p',
  '.page-body > .journal-container > h2',
].join(',');
const STILL_ROUTES = /^\/(admin|author|reviewer)-dashboard|^\/review\/|^\/certificate\/|^\/submitform/;

const SmoothScroll = () => {
  const { pathname } = useLocation();

  // Lenis drives the page scroll; GSAP's ticker runs it so ScrollTrigger stays in sync.
  useEffect(() => {
    if (prefersReducedMotion()) return undefined;
    lenis = new Lenis({
      duration: 1.1,
      easing: (t) => Math.min(1, 1.001 - 2 ** (-10 * t)),
      anchors: true,
      prevent: (node) => Boolean(node?.closest?.(NATIVE_SCROLL)) || document.body.style.overflow === 'hidden',
    });
    lenis.on('scroll', ScrollTrigger.update);
    const raf = (time) => lenis?.raf(time * 1000);
    gsap.ticker.add(raf);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(raf);
      lenis?.destroy();
      lenis = null;
    };
  }, []);

  // New page: start at the top, then reveal its blocks as they arrive (lists load after the route renders).
  useEffect(() => {
    if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
    else window.scrollTo(0, 0);

    if (prefersReducedMotion() || STILL_ROUTES.test(pathname)) return undefined;
    const main = document.getElementById('main-content');
    if (!main) return undefined;

    const seen = new WeakSet();
    const triggers = [];
    const reveal = () => {
      const fresh = [...main.querySelectorAll(REVEAL)].filter((el) => !seen.has(el) && !el.closest('.journal-hero'));
      if (!fresh.length) return;
      fresh.forEach((el) => seen.add(el));
      gsap.set(fresh, { autoAlpha: 0, y: 28 });
      triggers.push(...ScrollTrigger.batch(fresh, {
        start: 'top 92%',
        once: true,
        onEnter: (batch) => gsap.to(batch, {
          autoAlpha: 1, y: 0, duration: 0.7, ease: 'power3.out', stagger: 0.08, overwrite: true, clearProps: 'transform,opacity,visibility',
        }),
      }));
    };

    let timer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => { reveal(); ScrollTrigger.refresh(); }, 60);
    });
    reveal();
    observer.observe(main, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      clearTimeout(timer);
      triggers.forEach((t) => t.kill());
    };
  }, [pathname]);

  return null;
};

export default SmoothScroll;
