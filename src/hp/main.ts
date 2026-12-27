import './hp.css';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// 1. Mobile Navigation Toggle
const menuToggle = document.getElementById('menu-toggle') as HTMLButtonElement | null;
const mobileNav = document.getElementById('mobile-nav') as HTMLDivElement | null;

function setMobileNavOpen(open: boolean): void {
  if (!menuToggle || !mobileNav) return;
  menuToggle.setAttribute('aria-expanded', String(open));
  menuToggle.setAttribute('aria-label', open ? 'メニューを閉じる' : 'メニューを開く');
  mobileNav.hidden = !open;
  document.body.style.overflow = open ? 'hidden' : '';
}

menuToggle?.addEventListener('click', () => {
  const isOpen = menuToggle.getAttribute('aria-expanded') === 'true';
  setMobileNavOpen(!isOpen);
});

mobileNav?.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => setMobileNavOpen(false));
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menuToggle?.getAttribute('aria-expanded') === 'true') {
    setMobileNavOpen(false);
    menuToggle.focus();
  }
});

// 2. Interactive Operation Screenshot Switcher
const SHOT_MAP: Record<string, { src: string; alt: string }> = {
  glide: {
    src: './images/hp-glide.webp',
    alt: '手元の3Dチップから上へスライドしてレイズ額を調整している画面',
  },
  fold: {
    src: './images/hp-fold.webp',
    alt: '手元の3Dチップから左へスライドしてフォールドを選択している画面',
  },
};

const experienceImg = document.getElementById('experience-img') as HTMLImageElement | null;
const tabButtons = document.querySelectorAll<HTMLButtonElement>('[data-shot-tab]');
const tabPanels = document.querySelectorAll<HTMLElement>('[data-shot-panel]');

tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.shotTab;
    if (!key || !SHOT_MAP[key]) return;

    tabButtons.forEach((b) => {
      const active = b.dataset.shotTab === key;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });

    tabPanels.forEach((panel) => {
      panel.hidden = panel.dataset.shotPanel !== key;
    });

    if (experienceImg) {
      experienceImg.src = SHOT_MAP[key].src;
      experienceImg.alt = SHOT_MAP[key].alt;
    }
  });
});

// 3. Scroll Reveals via IntersectionObserver (once, zero unthrottled scroll listeners)
const revealTargets = document.querySelectorAll<HTMLElement>('.reveal');
if (reducedMotion || typeof IntersectionObserver === 'undefined') {
  revealTargets.forEach((el) => el.classList.add('is-visible'));
} else {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
  );
  revealTargets.forEach((el) => observer.observe(el));
}

// 4. Mandatory Tagline Phrase-by-Phrase Scroll Reveal (B11)
const taglineRoot = document.getElementById('tagline-reveal');
const phrases = taglineRoot
  ? Array.from(taglineRoot.querySelectorAll<HTMLElement>('.tl-phrase'))
  : [];

if (phrases.length > 0) {
  if (reducedMotion || typeof IntersectionObserver === 'undefined') {
    phrases.forEach((p) => p.classList.add('is-lit'));
  } else {
    let rafPending = false;
    let active = false;

    const updateTagline = () => {
      rafPending = false;
      if (!taglineRoot) return;
      const rect = taglineRoot.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const progress = Math.max(0, Math.min(1, (vh * 0.82 - rect.top) / (vh * 0.48)));
      const litCount = Math.max(1, Math.ceil(progress * phrases.length));
      phrases.forEach((el, idx) => {
        el.classList.toggle('is-lit', idx < litCount);
      });
    };

    const onScroll = () => {
      if (!active || rafPending) return;
      rafPending = true;
      requestAnimationFrame(updateTagline);
    };

    const tlObserver = new IntersectionObserver(
      (entries) => {
        active = entries.some((e) => e.isIntersecting);
        if (active) updateTagline();
      },
      { threshold: 0 }
    );
    tlObserver.observe(taglineRoot!);
    window.addEventListener('scroll', onScroll, { passive: true });
    updateTagline();
  }
}
