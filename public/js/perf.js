/**
 * Small rendering optimisations that are invisible to the visitor: background
 * tabs pause CSS animations, and off-screen cards/list items pause their
 * animations until they scroll near the viewport. Nothing about layout, data
 * or behaviour changes.
 */

const ANIMATED_ROOTS = [
  '.post',
  '.grid-item',
  '.conv-item',
  '.notif-item',
  '.skeleton',
  '.weather-layer',
  '.music-player',
  '.pm',
  '.st',
  '.creator-light',
].join(',');

export function initPerf() {
  const root = document.documentElement;
  const syncHidden = () => {
    root.classList.toggle('is-tab-hidden', !!document.hidden);
  };
  syncHidden();
  document.addEventListener('visibilitychange', syncHidden);

  if (typeof IntersectionObserver !== 'function' || typeof MutationObserver !== 'function') return;

  const seen = new WeakSet();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      entry.target.classList.toggle('anim-paused', !entry.isIntersecting);
    }
  }, { rootMargin: '100px 0px 100px 0px' });

  const watchTree = (node) => {
    if (!node || node.nodeType !== 1) return;
    const found = [];
    if (node.matches(ANIMATED_ROOTS)) found.push(node);
    if (node.querySelectorAll) {
      for (const item of node.querySelectorAll(ANIMATED_ROOTS)) found.push(item);
    }
    for (const item of found) {
      if (seen.has(item)) continue;
      seen.add(item);
      observer.observe(item);
    }
  };

  watchTree(document.body);
  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1) watchTree(node);
      }
    }
  });
  mutations.observe(document.body, { childList: true, subtree: true });
}
