import { useEffect } from 'react';
import { gsap } from 'gsap';
import { prefersReducedMotion } from './SmoothScroll';

// Home hero: an interactive Vanta "net" behind the copy, plus a GSAP entrance.
// three.js and Vanta load only here, on screens wide enough to enjoy them.
const useHeroMotion = (heroRef, netRef) => {
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || prefersReducedMotion()) return undefined;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      tl.from('.hero-badge', { y: 16, autoAlpha: 0, duration: 0.6 })
        .from('.hero-copy .eyebrow', { y: 16, autoAlpha: 0, duration: 0.5 }, '-=0.35')
        .from('.hero-title-line', { yPercent: 110, duration: 0.9, stagger: 0.12 }, '-=0.25')
        .from('.hero-description', { y: 18, autoAlpha: 0, duration: 0.6 }, '-=0.5')
        .from('.hero-actions > *', { y: 16, autoAlpha: 0, duration: 0.5, stagger: 0.1 }, '-=0.35')
        .from('.hero-illustration', { scale: 0.9, autoAlpha: 0, duration: 1.1 }, 0.2);
      gsap.to('.hero-illustration', { y: -12, duration: 3.2, ease: 'sine.inOut', yoyo: true, repeat: -1, delay: 1.3 });
    }, hero);

    let effect = null;
    let cancelled = false;
    if (netRef.current && window.matchMedia('(min-width: 768px)').matches) {
      Promise.all([import('three'), import('vanta/dist/vanta.net.min')]).then(([THREE, NET]) => {
        if (cancelled || !netRef.current) return;
        effect = (NET.default || NET)({
          el: netRef.current,
          THREE,
          mouseControls: true,
          touchControls: true,
          gyroControls: false,
          minHeight: 200,
          minWidth: 200,
          scale: 1,
          scaleMobile: 1,
          // Opaque navy so the white lines blend additively and glow; the CSS tint above restores the blue gradient.
          color: 0xffffff,
          backgroundColor: 0x062f50,
          points: 7,
          maxDistance: 23,
          spacing: 22,
          showDots: true,
        });
        netRef.current.classList.add('is-ready');
      }).catch(() => {});
    }

    return () => {
      cancelled = true;
      ctx.revert();
      effect?.destroy();
    };
  }, [heroRef, netRef]);
};

export default useHeroMotion;
