/**
 * The screen shown after signing in to a temporarily deactivated account.
 * Nothing is deleted; the owner can reactivate the same account here.
 */
import { el, icon, toast } from '../ui.js';
import { api } from '../api.js';
import { setUser, emit, navigate } from '../store.js';
import { t } from '../i18n.js';

export function renderDeactivated(mount) {
  const wrap = el('div', { class: 'container deactivated-wrap' });
  const card = el('div', { class: 'frame deactivated-card' },
    el('span', { class: 'deactivated-icon' }, icon('pause')),
    el('h1', { class: 'deactivated-title', text: t('deactivate.screenTitle') }),
    el('p', { class: 'hint', text: t('deactivate.screenBody') }),
  );
  const reactivate = el('button', { class: 'btn btn-primary', type: 'button' },
    icon('unlock', 'sm'), t('deactivate.reactivate'));
  const logout = el('button', { class: 'btn btn-ghost', type: 'button' }, t('deactivate.logout'));

  reactivate.addEventListener('click', async () => {
    reactivate.disabled = true;
    try {
      const { user } = await api.reactivateAccount();
      toast(t('deactivate.reactivated'), 'success');
      setUser(user);
      emit('authed');
    } catch (error) {
      toast(error.message || t('deactivate.reactivateFailed'), 'error');
      reactivate.disabled = false;
    }
  });
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try { await api.logout(); } catch { /* ignore */ }
    emit('logout');
    navigate('/');
  });

  card.appendChild(el('div', { class: 'deactivated-actions' }, reactivate, logout));
  wrap.appendChild(card);
  mount.appendChild(wrap);
}