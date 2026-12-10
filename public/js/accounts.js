/**
 * Multi-account switcher.
 *
 * The server groups this browser's sessions under an HttpOnly device id, so the
 * client only ever asks "which accounts are signed in here?" and "make this one
 * current". Tokens stay in cookies; nothing is stored in JavaScript. Switching
 * reloads the page, which guarantees that no in-memory state from the previous
 * account (feed, conversations, notifications) can leak into the next one.
 */

import { el, icon, avatar, openModal, confirmDialog, toast } from './ui.js';
import { api } from './api.js';
import { emit, navigate } from './store.js';
import { t } from './i18n.js';

/** Open the login screen in "add another account" mode. The query flag lets the
 *  router render the auth screen even though someone is already signed in. */
export function startAddAccount() {
  navigate('/login?add=1');
}

function accountRow(account) {
  const row = el('div', { class: `account-row${account.current ? ' is-current' : ''}` });

  const pick = el('button', {
    class: 'account-pick', type: 'button',
    disabled: account.current,
    onClick: async () => {
      if (account.current) return;
      pick.disabled = true;
      try {
        await api.switchAccount(account.id);
        // A full reload discards every trace of the previous account's state.
        location.hash = '#/';
        location.reload();
      } catch (error) {
        pick.disabled = false;
        toast(error.message, 'error');
      }
    },
  },
    avatar(account, 36),
    el('span', { class: 'account-copy' },
      el('span', { class: 'account-name', text: account.displayName || account.username }),
      el('span', { class: 'account-handle', text: `@${account.username}` })),
    account.current ? el('span', { class: 'account-current', text: t('accounts.current') }) : null,
  );
  row.appendChild(pick);

  if (!account.current) {
    row.appendChild(el('button', {
      class: 'icon-btn plain account-remove', type: 'button',
      'aria-label': t('accounts.remove'), title: t('accounts.remove'),
      onClick: async () => {
        const ok = await confirmDialog({
          title: t('accounts.remove'),
          message: t('accounts.removeConfirm', { username: account.username }),
          confirmLabel: t('accounts.remove'),
          danger: true,
        });
        if (!ok) return;
        try {
          await api.removeAccount(account.id);
          row.remove();
          toast(t('accounts.removed'), 'success');
        } catch (error) {
          toast(error.message, 'error');
        }
      },
    }, icon('close', 'sm')));
  }

  return row;
}

/** The switcher sheet opened from the header avatar. */
export function openAccountMenu() {
  openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('accounts.title') })));
    box.appendChild(el('p', { class: 'muted', text: t('accounts.hint') }));

    const list = el('div', { class: 'account-list' });
    box.appendChild(list);

    const add = el('button', {
      class: 'sheet-item account-add', type: 'button',
      onClick: () => { close(); startAddAccount(); },
    }, icon('plus', 'sm'), el('span', { text: t('accounts.add') }));

    const signOut = el('button', {
      class: 'sheet-item danger', type: 'button',
      onClick: () => { close(); emit('logout'); },
    }, icon('logout', 'sm'), el('span', { text: t('action.logout') }));

    const actions = el('div', { class: 'account-menu-actions' }, add, signOut);
    box.appendChild(actions);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.close'))));

    list.appendChild(el('div', { class: 'account-loading', text: t('app.loading') }));
    (async () => {
      let accounts = [];
      try {
        ({ accounts } = await api.accounts());
      } catch (error) {
        list.replaceChildren(el('p', { class: 'form-error', text: error.message }));
        return;
      }
      list.replaceChildren();
      if (!accounts.length) {
        list.appendChild(el('p', { class: 'muted', text: t('accounts.only') }));
        return;
      }
      for (const account of accounts) list.appendChild(accountRow(account));
      if (accounts.length === 1) {
        list.appendChild(el('p', { class: 'hint', text: t('accounts.only') }));
      }
    })();
  });
}