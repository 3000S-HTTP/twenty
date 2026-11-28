import { el, emptyState } from '../ui.js';
import { navigate } from '../store.js';
import { t } from '../i18n.js';

export function renderNotFound(mount, error) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(emptyState(
    error ? 'close' : 'compass',
    error ? t('notfound.errorTitle') : t('notfound.title'),
    error ? error.message : t('notfound.message'),
    el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/') }, t('notfound.goHome')),
  ));
  mount.appendChild(wrap);
}