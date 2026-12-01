import { el, icon, avatar, timeAgo, clockTime, dayLabel, toast, clear, spinner, creatorBadge, openModal, confirmDialog } from '../ui.js';
import { api } from '../api.js';
import { state, navigate, refreshConversations, bindRoute } from '../store.js';
import { openUserPicker } from '../components.js';
import { t, formatNumber } from '../i18n.js';
import { playSfx } from '../sfx.js';

/** Copy text to the clipboard with a fallback for older/insecure contexts. */
async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through */
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

const excerpt = (text, max = 70) => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

export async function renderMessages(mount, { id } = {}) {
  const convId = id ? Number(id) : null;

  const wrap = el('div', { class: 'container wide' });
  mount.appendChild(wrap);

  const layout = el('div', { class: `messages-layout${convId ? ' split' : ''}` });
  const listPanel = el('div', { class: 'conv-panel frame' });
  const chatPanel = el('div', { class: 'chat-panel' });
  layout.append(listPanel, chatPanel);
  wrap.appendChild(layout);

  if (!state.conversations.length) await refreshConversations();

  async function newConversation() {
    openUserPicker(async (user) => {
      try {
        const { conversation } = await api.openConversation(user.username);
        await refreshConversations();
        navigate(`/messages/${conversation.id}`);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  function convItem(conv) {
    return el('button', {
      class: `conv-item${conv.id === convId ? ' active' : ''}`,
      type: 'button',
      onClick: () => navigate(`/messages/${conv.id}`),
    },
      avatar(conv.other, 48),
      el('div', { class: 'who' },
        el('span', { class: 'name' },
          el('span', { class: 'name-row' },
            el('span', { text: conv.other.displayName || conv.other.username }),
            creatorBadge(conv.other),
          ),
          conv.unread ? el('span', { class: 'badge', text: formatNumber(conv.unread) }) : null,
        ),
        el('span', {
          class: 'last',
          text: conv.lastMessage
            ? (conv.lastMessage.mine ? `${t('messages.you')} ${conv.lastMessage.body}` : conv.lastMessage.body)
            : t('messages.sayHello'),
        }),
      ),
      el('span', { class: 'when', text: conv.lastMessage ? timeAgo(conv.lastMessage.createdAt) : '' }),
    );
  }

  function paintList() {
    clear(listPanel);
    listPanel.appendChild(el('div', { class: 'chat-head' },
      el('h2', { style: { fontSize: '.95rem' } }, icon('chat', 'sm'), ' ', t('messages.title')),
      el('div', { style: { marginInlineStart: 'auto' } }),
      el('button', { class: 'btn sm', type: 'button', onClick: newConversation }, icon('messagePlus', 'sm'), t('action.new')),
    ));

    const list = el('div', { class: 'conv-list' });
    if (!state.conversations.length) {
      list.appendChild(el('p', { class: 'muted', style: { padding: '1rem' }, text: t('messages.empty') }));
    } else {
      for (const conv of state.conversations) list.appendChild(convItem(conv));
    }
    listPanel.appendChild(list);
  }

  paintList();
  bindRoute('conversations', paintList);

  if (!convId) {
    chatPanel.appendChild(el('div', { class: 'frame', style: { padding: '2.5rem 1rem', textAlign: 'center' } },
      el('p', { class: 'muted', text: t('messages.pick') })));
    return;
  }

  await paintChat(convId);

  async function paintChat(targetId) {
    clear(chatPanel);
    chatPanel.appendChild(spinner());

    let data;
    try {
      data = await api.messages(targetId, { limit: 50 });
    } catch (error) {
      clear(chatPanel);
      chatPanel.appendChild(el('div', { class: 'frame', style: { padding: '1.5rem' } },
        el('p', { class: 'muted', text: error.message })));
      return;
    }

    const conv = data.conversation;
    clear(chatPanel);

    let lastId = 0;
    let lastDay = '';
    const bubbles = el('div', { class: 'bubbles' });

    // Per-chat interaction state.
    const messagesById = new Map();
    const nodesById = new Map();
    const selected = new Set();
    let selectMode = false;
    let repliedTo = null;

    const otherName = conv.other.displayName || conv.other.username;

    /* ---- rendering ---------------------------------------------------- */

    function renderBubble(message) {
      const row = el('div', {
        class: `bubble-row${message.mine ? ' mine' : ''}${selectMode ? ' selecting' : ''}${selected.has(message.id) ? ' selected' : ''}`,
      });
      row.dataset.id = String(message.id);

      const msg = el('div', { class: 'msg' });

      if (message.replyToId) {
        const original = messagesById.get(message.replyToId);
        msg.appendChild(el('button', {
          class: 'reply-quote', type: 'button',
          onClick: (event) => {
            event.stopPropagation();
            const target = nodesById.get(message.replyToId);
            if (target) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
          },
        },
          el('span', {
            class: 'reply-quote-name',
            text: original ? (original.mine ? t('messages.you') : otherName) : t('messages.replyUnavailable'),
          }),
          el('span', { class: 'reply-quote-text', text: original ? excerpt(original.body) : '' }),
        ));
      }

      msg.appendChild(el('span', { class: 'msg-text', text: message.body }));
      if (message.editedAt) msg.appendChild(el('span', { class: 'msg-edited', text: t('messages.edited') }));
      msg.appendChild(el('span', { class: 'stamp', text: clockTime(message.createdAt) }));

      const menu = el('button', { class: 'msg-menu', type: 'button', 'aria-label': t('messages.actions') }, icon('dots', 'sm'));
      menu.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!selectMode) openSheet(message);
      });

      row.append(msg, menu);
      row.addEventListener('click', () => {
        if (selectMode) toggleSelect(message.id);
      });
      return row;
    }

    function append(message, scroll = true) {
      messagesById.set(message.id, message);
      const day = dayLabel(message.createdAt);
      if (day !== lastDay) {
        bubbles.appendChild(el('div', { class: 'day-sep', text: day }));
        lastDay = day;
      }
      const row = renderBubble(message);
      bubbles.appendChild(row);
      nodesById.set(message.id, row);
      lastId = Math.max(lastId, message.id);
      if (scroll) requestAnimationFrame(() => { bubbles.scrollTop = bubbles.scrollHeight; });
    }

    function replaceBubble(message) {
      const row = nodesById.get(message.id);
      if (!row) return;
      const fresh = renderBubble(message);
      nodesById.set(message.id, fresh);
      row.replaceWith(fresh);
    }

    function removeNode(messageId) {
      const row = nodesById.get(messageId);
      if (row) row.remove();
      nodesById.delete(messageId);
      messagesById.delete(messageId);
      selected.delete(messageId);
    }

    /* ---- reply -------------------------------------------------------- */

    const replyBar = el('div', { class: 'reply-bar', style: { display: 'none' } });
    function paintReplyBar() {
      clear(replyBar);
      if (!repliedTo) {
        replyBar.style.display = 'none';
        return;
      }
      replyBar.style.display = '';
      replyBar.append(
        el('div', { class: 'reply-bar-body' },
          el('span', { class: 'reply-quote-name', text: repliedTo.mine ? t('messages.you') : otherName }),
          el('span', { class: 'reply-quote-text', text: excerpt(repliedTo.body) }),
        ),
        el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.cancel'), onClick: () => { repliedTo = null; paintReplyBar(); } }, icon('close', 'sm')),
      );
    }

    function startReply(message) {
      repliedTo = message;
      paintReplyBar();
      input.focus();
    }

    /* ---- action sheet ------------------------------------------------- */

    function openSheet(message) {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('messages.actions') })));
        const sheet = el('div', { class: 'sheet' });
        const item = (label, iconName, danger, onClick) => el('button', {
          class: `sheet-item${danger ? ' danger' : ''}`, type: 'button',
          onClick: () => { close(); onClick(); },
        }, icon(iconName, 'sm'), el('span', { text: label }));

        sheet.appendChild(item(t('messages.reply'), 'reply', false, () => startReply(message)));
        sheet.appendChild(item(t('messages.copy'), 'copy', false, async () => {
          const ok = await copyText(message.body);
          toast(t(ok ? 'messages.copied' : 'messages.copyFailed'), ok ? 'success' : 'error');
        }));
        if (message.mine) sheet.appendChild(item(t('messages.edit'), 'pencil', false, () => openEdit(message)));
        sheet.appendChild(item(t('messages.select'), 'select', false, () => {
          setSelectMode(true);
          toggleSelect(message.id);
        }));
        if (message.mine) sheet.appendChild(item(t('action.delete'), 'trash', true, () => removeOne(message)));
        box.appendChild(sheet);
      });
    }

    function openEdit(message) {
      openModal((box, close) => {
        const area = el('textarea', { maxlength: '2000' });
        area.value = message.body;
        box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('messages.editTitle') })));
        box.appendChild(el('div', { class: 'field' }, area));
        const save = el('button', { class: 'btn btn-primary', type: 'button' }, t('edit.save'));
        save.addEventListener('click', async () => {
          const text = area.value.trim();
          if (!text) return;
          save.disabled = true;
          try {
            const { message: updated } = await api.editMessage(message.id, text);
            messagesById.set(updated.id, updated);
            replaceBubble(updated);
            close();
          } catch (error) {
            toast(error.message, 'error');
            save.disabled = false;
          }
        });
        box.appendChild(el('div', { class: 'modal-actions' },
          el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
          save,
        ));
      });
    }

    async function removeOne(message) {
      const ok = await confirmDialog({
        title: t('messages.deleteTitle'),
        message: t('messages.deleteMessage'),
        confirmLabel: t('action.delete'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteMessage(message.id);
        removeNode(message.id);
        refreshConversations();
      } catch (error) {
        toast(error.message, 'error');
      }
    }

    /* ---- select mode -------------------------------------------------- */

    const selectBar = el('div', { class: 'select-bar', style: { display: 'none' } });
    const selectCount = el('span', { class: 'select-count' });

    function paintSelectBar() {
      if (!selectMode) {
        selectBar.style.display = 'none';
        return;
      }
      selectBar.style.display = '';
      selectCount.textContent = t('messages.selected', { count: formatNumber(selected.size) });
    }

    function setSelectMode(on) {
      selectMode = on;
      if (!on) selected.clear();
      for (const [id, row] of nodesById) {
        row.classList.toggle('selecting', on);
        row.classList.toggle('selected', selected.has(id));
      }
      paintSelectBar();
    }

    function toggleSelect(messageId) {
      if (selected.has(messageId)) selected.delete(messageId);
      else selected.add(messageId);
      const row = nodesById.get(messageId);
      if (row) row.classList.toggle('selected', selected.has(messageId));
      paintSelectBar();
    }

    async function bulkDelete() {
      if (!selected.size) return;
      const count = selected.size;
      const ok = await confirmDialog({
        title: t('messages.deleteManyTitle', { count: formatNumber(count) }),
        message: t('messages.deleteMessage'),
        confirmLabel: t('action.delete'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      const ids = [...selected];
      try {
        const { deleted } = await api.deleteMessages(ids);
        for (const messageId of deleted || ids) removeNode(messageId);
        setSelectMode(false);
        refreshConversations();
        toast(t('messages.deletedMany', { count: formatNumber((deleted || ids).length) }), 'success');
      } catch (error) {
        toast(error.message, 'error');
      }
    }

    async function removeConversation() {
      const ok = await confirmDialog({
        title: t('messages.deleteChatTitle', { name: otherName }),
        message: t('messages.deleteChatMessage'),
        confirmLabel: t('action.delete'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteConversation(targetId);
        await refreshConversations();
        toast(t('messages.chatDeleted'), 'success');
        navigate('/messages');
      } catch (error) {
        toast(error.message, 'error');
      }
    }

    selectBar.append(
      selectCount,
      el('div', { class: 'spacer', style: { marginInlineStart: 'auto' } }),
      el('button', { class: 'btn sm', type: 'button', onClick: () => setSelectMode(false) }, t('action.cancel')),
      el('button', { class: 'btn sm btn-danger', type: 'button', onClick: bulkDelete }, icon('trash', 'sm'), t('action.delete')),
    );

    /* ---- head + composer --------------------------------------------- */

    const head = el('div', { class: 'chat-head' },
      el('button', { class: 'icon-btn plain chat-back', type: 'button', 'aria-label': t('messages.back'), onClick: () => navigate('/messages') }, icon('back')),
      avatar(conv.other, 40),
      el('a', { class: 'who', href: `#/u/${encodeURIComponent(conv.other.username)}` },
        el('span', { class: 'name name-row' },
          el('span', { text: otherName }),
          creatorBadge(conv.other),
        ),
        el('span', { class: 'handle', text: `@${conv.other.username}` }),
      ),
      el('div', { class: 'spacer', style: { marginInlineStart: 'auto' } }),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('messages.select'), title: t('messages.select'), onClick: () => setSelectMode(!selectMode) }, icon('select')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('messages.deleteChat'), title: t('messages.deleteChat'), onClick: removeConversation }, icon('trash')),
    );

    const input = el('input', { type: 'text', placeholder: t('messages.placeholder'), autocomplete: 'off', maxlength: '2000', 'aria-label': t('messages.placeholder') });
    const form = el('form', { class: 'chat-form' },
      input,
      el('button', { class: 'btn btn-primary', type: 'submit', 'aria-label': t('messages.send') }, icon('send', 'sm')),
    );

    let sending = false;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const body = input.value.trim();
      if (!body || sending) return;
      sending = true;
      input.value = '';
      input.disabled = true;
      const replyTarget = repliedTo;
      try {
        const { message } = await api.sendMessage(targetId, body, replyTarget ? replyTarget.id : undefined);
        playSfx('send');
        repliedTo = null;
        paintReplyBar();
        append(message);
        refreshConversations();
      } catch (error) {
        toast(error.message, 'error');
        input.value = body;
      } finally {
        sending = false;
        input.disabled = false;
        input.focus();
      }
    });

    const footer = el('div', { class: 'chat-footer' }, replyBar, selectBar, form);
    chatPanel.append(head, bubbles, footer);
    paintReplyBar();
    for (const message of data.messages) append(message, false);
    requestAnimationFrame(() => { bubbles.scrollTop = bubbles.scrollHeight; });
    input.focus();

    bindRoute('tick', async () => {
      if (!document.body.contains(chatPanel)) return;
      try {
        const { messages } = await api.messages(targetId, { since: lastId });
        const fresh = messages.filter((m) => m.id > lastId);
        if (fresh.length) {
          for (const message of fresh) append(message);
          refreshConversations();
        }
      } catch {
        /* transient */
      }
    });

    bindRoute('message:new', (payload) => {
      const message = payload?.message;
      if (message && message.conversationId === targetId && message.id > lastId) append(message);
    });
  }
}
