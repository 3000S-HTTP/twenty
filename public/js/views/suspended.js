/**
 * Full-screen state shown while the signed-in account is suspended. The
 * server only allows account, moderation, appeal, notification and public
 * announcement endpoints in this state; this screen offers the permitted ones.
 */

import { el, icon, toast, spinner, clear } from '../ui.js';
import { api } from '../api.js';
import { state, setUser, emit } from '../store.js';
import { t } from '../i18n.js';
import { renderMyModeration } from '../moderation-ui.js';

export function renderSuspended(mount) {
  const wrap = el('div', { class: 'container narrow suspended-screen' });
  mount.appendChild(wrap);

  const user = state.user;
  wrap.appendChild(el('div', { class: 'suspended-card frame' },
    el('div', { class: 'suspended-head' },
      icon('shield', 'lg'),
      el('h1', { class: 'page-title', text: t('moderation.suspendedTitle') }),
    ),
    el('p', { class: 'hint', text: t('moderation.suspendedBody') }),
    el('p', { class: 'suspended-handle', text: `@${user.username}` }),
  ));

  const refresh = el('button', { class: 'btn sm', type: 'button' }, icon('retry', 'sm'), t('moderation.reload'));
  const signOut = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('logout', 'sm'), t('moderation.logout'));
  wrap.appendChild(el('div', { class: 'suspended-actions' }, refresh, signOut));

  const moderation = el('div', { class: 'suspended-moderation' });
  wrap.appendChild(moderation);

  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    const loader = spinner();
    wrap.appendChild(loader);
    try {
      const data = await api.me();
      setUser(data.user);
      clear(loader);
      emit('route');
    } catch (error) {
      clear(loader);
      refresh.disabled = false;
      toast(error.message, 'error');
    }
  });

  signOut.addEventListener('click', () => {
    signOut.disabled = true;
    emit('logout');
  });

  renderMyModeration(moderation);
}
