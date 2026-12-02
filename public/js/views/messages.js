import { el, icon, avatar, timeAgo, clockTime, dayLabel, toast, clear, spinner, creatorBadge, openModal, confirmDialog, authorName } from '../ui.js';
import { api } from '../api.js';
import { state, navigate, refreshConversations, bindRoute } from '../store.js';
import { openUserPicker } from '../components.js';
import { t, formatNumber } from '../i18n.js';

/** The direct-message reaction set. This is intentionally separate from post
 *  likes, and never includes the retired "smile". */
const MESSAGE_REACTIONS = ['heart', 'star', 'sparkle', 'thumbsUp'];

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
  return value.length > max ? `${value.slice(0, max - 1)}...` : value;
};

export async function renderMessages(mount, { id } = {}) {
  const convId = id ? Number(id) : null;

  const wrap = el('div', { class: 'container wide' });
  mount.appendChild(wrap);

  // Lock the document while a conversation is open: the chat column fills the
  // viewport and `.bubbles` becomes the only scroll area. The router clears
  // this class on the next navigation.
  if (convId) document.body.classList.add('chat-open');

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
            el('span', { text: authorName(conv.other) }),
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
      document.body.classList.remove('chat-open');
      clear(chatPanel);
      chatPanel.appendChild(el('div', { class: 'frame', style: { padding: '1.5rem' } },
        el('p', { class: 'muted', text: error.message })));
      return;
    }

    const conv = data.conversation;
    clear(chatPanel);

    let lastId = 0;
    let lastDay = '';
    let pinned = Array.isArray(data.pinned) ? data.pinned.slice() : [];
    const bubbles = el('div', { class: 'bubbles' });

    // Per-chat interaction state.
    const messagesById = new Map();
    const nodesById = new Map();
    const selected = new Set();
    let selectMode = false;
    let repliedTo = null;

    const otherName = authorName(conv.other);

    /* ---- receipts ----------------------------------------------------- */

    /** Show "Sent" under the newest own message, or "Seen" once the other
     *  person's read time overtakes it. Disabled receipts report 0, so the
     *  label quietly stays "Sent". */
    function paintStatus() {
      let newestMine = null;
      for (const message of messagesById.values()) {
        if (message.mine && (!newestMine || message.id > newestMine.id)) newestMine = message;
      }
      for (const [id, row] of nodesById) {
        const status = row.querySelector('.msg-status');
        if (!status) continue;
        if (newestMine && Number(id) === newestMine.id) {
          const seen = Number(conv.otherLastReadAt) > 0 && Number(conv.otherLastReadAt) >= newestMine.createdAt;
          status.textContent = t(seen ? 'messages.seen' : 'messages.sent');
          status.classList.toggle('seen', seen);
        } else {
          status.textContent = '';
          status.classList.remove('seen');
        }
      }
    }

    /* ---- locate a message --------------------------------------------- */

    function jumpTo(messageId) {
      const target = nodesById.get(messageId);
      if (!target) {
        toast(t('messages.replyGone'), 'error');
        return;
      }
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 1600);
    }

    /* ---- reactions ---------------------------------------------------- */

    function reactionBar(message) {
      const summary = message.reactions;
      const counts = summary && summary.counts ? summary.counts : null;
      if (!counts) return null;
      const active = MESSAGE_REACTIONS.filter((id) => Number(counts[id]) > 0);
      if (!active.length) return null;
      const bar = el('span', { class: 'msg-reactions' });
      for (const id of active) {
        bar.appendChild(el('span', { class: `msg-reaction${summary.mine === id ? ' mine' : ''}` },
          icon(id, 'sm'),
          el('span', { text: formatNumber(counts[id]) }),
        ));
      }
      return bar;
    }

    function openReactionPicker(message) {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('messages.react') })));
        const row = el('div', { class: 'reaction-picker' });
        for (const id of MESSAGE_REACTIONS) {
          const mine = message.reactions && message.reactions.mine === id;
          const btn = el('button', {
            class: `reaction-pick${mine ? ' active' : ''}`,
            type: 'button',
            'aria-label': t(`reaction.${id}`),
            title: t(`reaction.${id}`),
          }, icon(id));
          btn.addEventListener('click', () => {
            close();
            applyReaction(message, mine ? '' : id);
          });
          row.appendChild(btn);
        }
        box.appendChild(row);
      });
    }

    async function applyReaction(message, reaction) {
      try {
        const { reactions } = await api.reactMessage(message.id, reaction || '');
        message.reactions = reactions;
        replaceBubble(message);
        paintStatus();
      } catch (error) {
        toast(error.message || t('messages.reactionFailed'), 'error');
      }
    }

    /* ---- pins --------------------------------------------------------- */

    async function pinMessage(message) {
      try {
        const result = await api.pinMessage(targetId, message.id);
        if (Array.isArray(result.pinned)) pinned = result.pinned;
        paintPinned();
        toast(t('messages.pinned'), 'success');
      } catch (error) {
        toast(error.message || t('messages.pinFailed'), 'error');
      }
    }

    async function unpinMessage(message) {
      try {
        const result = await api.unpinMessage(message.id);
        if (Array.isArray(result.pinned)) pinned = result.pinned;
        paintPinned();
        toast(t('messages.unpinned'), 'success');
      } catch (error) {
        toast(error.message || t('messages.pinFailed'), 'error');
      }
    }

    const isPinned = (messageId) => pinned.some((item) => item.messageId === messageId);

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
          title: t('messages.jump'), 'aria-label': t('messages.jump'),
          onClick: (event) => {
            event.stopPropagation();
            jumpTo(message.replyToId);
          },
        },
          el('span', {
            class: 'reply-quote-name',
            text: original ? (original.mine ? t('messages.you') : otherName) : t('messages.replyUnavailable'),
          }),
          el('span', {
            class: 'reply-quote-text',
            text: original ? excerpt(original.body) : t('messages.replyGone'),
          }),
        ));
      }

      msg.appendChild(el('span', { class: 'msg-text', dir: 'auto', text: message.body }));
      if (message.editedAt) msg.appendChild(el('span', { class: 'msg-edited', text: t('messages.edited') }));

      const reactions = reactionBar(message);
      if (reactions) msg.appendChild(reactions);

      msg.appendChild(el('span', { class: 'stamp' },
        el('span', { class: 'stamp-time', text: clockTime(message.createdAt) }),
        message.mine ? el('span', { class: 'msg-status' }) : null,
      ));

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
      paintStatus();
      if (scroll) {
        // Twice on the next frames: the first pass lands at the bottom, the
        // second absorbs any late reflow (native emoji font, "Sent" label).
        const toBottom = () => { bubbles.scrollTop = bubbles.scrollHeight; };
        requestAnimationFrame(() => { toBottom(); requestAnimationFrame(toBottom); });
      }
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
      pinned = pinned.filter((item) => item.messageId !== messageId);
      paintPinned();
      paintStatus();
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

        sheet.appendChild(item(t('messages.react'), 'heart', false, () => openReactionPicker(message)));
        sheet.appendChild(item(t('messages.reply'), 'reply', false, () => startReply(message)));
        sheet.appendChild(item(t('messages.copy'), 'copy', false, async () => {
          const ok = await copyText(message.body);
          toast(t(ok ? 'messages.copied' : 'messages.copyFailed'), ok ? 'success' : 'error');
        }));
        if (isPinned(message.id)) {
          sheet.appendChild(item(t('messages.unpin'), 'pin', false, () => unpinMessage(message)));
        } else {
          sheet.appendChild(item(t('messages.pin'), 'pin', false, () => pinMessage(message)));
        }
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
            const pinnedItem = pinned.find((item) => item.messageId === updated.id);
            if (pinnedItem) { pinnedItem.body = updated.body; paintPinned(); }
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

    /* ---- pinned area -------------------------------------------------- */

    const pinnedBox = el('div', { class: 'pinned-box' });
    function paintPinned() {
      clear(pinnedBox);
      if (!pinned.length) {
        pinnedBox.style.display = 'none';
        return;
      }
      pinnedBox.style.display = '';
      pinnedBox.appendChild(el('div', { class: 'pinned-head' },
        icon('pin', 'sm'),
        el('span', { class: 'pinned-title', text: t('messages.pinnedTitle') }),
        el('span', { class: 'pinned-count', text: formatNumber(pinned.length) }),
      ));
      const list = el('div', { class: 'pinned-list' });
      for (const item of pinned) {
        list.appendChild(el('button', {
          class: 'pinned-item', type: 'button', title: item.body,
          onClick: () => jumpTo(item.messageId),
        },
          el('span', { class: 'pinned-item-who', text: authorName(item.sender) }),
          el('span', { class: 'pinned-item-text', text: excerpt(item.body, 70) }),
        ));
      }
      pinnedBox.appendChild(list);
    }

    /* ---- typing + read receipts --------------------------------------- */

    const typingEl = el('span', { class: 'typing-note', style: { display: 'none' }, text: t('messages.typing') });
    let typingExpire = null;
    function showTyping(on) {
      conv.otherTyping = !!on;
      typingEl.style.display = on ? '' : 'none';
      clearTimeout(typingExpire);
      if (on) typingExpire = setTimeout(() => showTyping(false), 7000);
    }

    let typingSent = false;
    let typingTimer = null;
    let typingLastAt = 0;
    function stopTypingSignal() {
      clearTimeout(typingTimer);
      typingTimer = null;
      if (!typingSent) return;
      typingSent = false;
      typingLastAt = 0;
      api.typing(targetId, false).catch(() => {});
    }
    function onInputChange() {
      if (!input.value.trim()) { stopTypingSignal(); return; }
      const nowTs = Date.now();
      if (!typingSent || nowTs - typingLastAt > 3000) {
        typingSent = true;
        typingLastAt = nowTs;
        api.typing(targetId, true).catch(() => {});
      }
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => stopTypingSignal(), 4500);
    }

    let lastMarkedAt = 0;
    function markReadNow() {
      const nowTs = Date.now();
      if (nowTs - lastMarkedAt < 1500) return;
      lastMarkedAt = nowTs;
      api.markRead(targetId).catch(() => {});
    }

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
      typingEl,
      el('div', { class: 'spacer', style: { marginInlineStart: 'auto' } }),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('messages.select'), title: t('messages.select'), onClick: () => setSelectMode(!selectMode) }, icon('select')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('messages.deleteChat'), title: t('messages.deleteChat'), onClick: removeConversation }, icon('trash')),
    );

    // A textarea (not a single-line input) so long messages wrap instead of
    // scrolling sideways, and it grows with the text up to a fixed ceiling.
    const input = el('textarea', {
      class: 'content-input', rows: '1', placeholder: t('messages.placeholder'),
      autocomplete: 'off', maxlength: '2000', dir: 'auto',
      'aria-label': t('messages.placeholder'),
    });
    const grow = () => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 144)}px`;
    };
    const form = el('form', { class: 'chat-form' },
      input,
      el('button', { class: 'btn btn-primary', type: 'submit', 'aria-label': t('messages.send') }, icon('send', 'sm')),
    );
    input.addEventListener('input', () => { onInputChange(); grow(); });
    input.addEventListener('blur', stopTypingSignal);
    input.addEventListener('keydown', (event) => {
      // Enter sends; Shift+Enter inserts a line break. Never intercept an IME.
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (input.value.trim() && !sending) form.requestSubmit();
      }
    });

    let sending = false;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const body = input.value.trim();
      if (!body || sending) return;
      sending = true;
      stopTypingSignal();
      input.value = '';
      input.style.height = 'auto';
      input.disabled = true;
      const replyTarget = repliedTo;
      try {
        const { message } = await api.sendMessage(targetId, body, replyTarget ? replyTarget.id : undefined);
        repliedTo = null;
        paintReplyBar();
        append(message);
        refreshConversations();
      } catch (error) {
        toast(error.message, 'error');
        input.value = body;
        grow();
      } finally {
        sending = false;
        input.disabled = false;
        input.focus();
      }
    });

    const footer = el('div', { class: 'chat-footer' }, replyBar, selectBar, form);
    const chatBox = el('div', { class: 'chat frame' });
    chatBox.append(head, pinnedBox, bubbles, footer);
    chatPanel.appendChild(chatBox);
    paintPinned();
    paintReplyBar();
    for (const message of data.messages) append(message, false);
    paintStatus();
    requestAnimationFrame(() => { bubbles.scrollTop = bubbles.scrollHeight; });
    input.focus();

    /* ---- live updates ------------------------------------------------- */

    bindRoute('tick', async () => {
      if (!document.body.contains(chatPanel)) return;
      try {
        const result = await api.messages(targetId, { since: lastId });
        if (result.conversation) {
          conv.otherLastReadAt = Number(result.conversation.otherLastReadAt) || 0;
          showTyping(result.conversation.otherTyping);
          paintStatus();
        }
        if (Array.isArray(result.pinned)) { pinned = result.pinned; paintPinned(); }
        const fresh = (result.messages || []).filter((message) => message.id > lastId);
        if (fresh.length) {
          for (const message of fresh) append(message);
          refreshConversations();
          if (document.visibilityState === 'visible') markReadNow();
        }
      } catch {
        /* transient */
      }
    });

    bindRoute('message:new', (payload) => {
      const message = payload?.message;
      if (!message || message.conversationId !== targetId || message.id <= lastId) return;
      append(message);
      if (document.visibilityState === 'visible') markReadNow();
    });

    bindRoute('sse:read', (payload) => {
      if (!payload || payload.conversationId !== targetId) return;
      conv.otherLastReadAt = Number(payload.lastReadAt) || 0;
      paintStatus();
    });

    bindRoute('sse:typing', (payload) => {
      if (!payload || payload.conversationId !== targetId) return;
      showTyping(payload.typing);
    });

    bindRoute('sse:message:reaction', (payload) => {
      if (!payload || payload.conversationId !== targetId) return;
      const message = messagesById.get(payload.messageId);
      if (!message) return;
      message.reactions = payload.reactions;
      replaceBubble(message);
      paintStatus();
    });

    const onVisibility = () => {
      if (!document.body.contains(chatPanel)) {
        document.removeEventListener('visibilitychange', onVisibility);
        return;
      }
      if (document.visibilityState === 'visible') markReadNow();
      else stopTypingSignal();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', stopTypingSignal);
  }
}
