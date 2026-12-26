import { el, icon, avatar, timeAgo, clockTime, dayLabel, toast, clear, spinner, creatorBadge, flowerBadge, openModal, confirmDialog, authorName } from '../ui.js';
import { api } from '../api.js';
import { state, navigate, refreshConversations, bindRoute, onRouteCleanup } from '../store.js';
import { openUserPicker } from '../components.js';
import { t, formatNumber } from '../i18n.js';
import { renderRichText } from '../rich.js';
import { buildPollComposer, pollWidget } from '../poll.js';
import {
  MAX_ATTACHMENT_BYTES, formatBytes, kindFromFile, kindLabel, prepareAttachment, uploadBlob,
  CompressionError, VoiceRecorder, VideoRecorder, audioPlayer, videoPlayer, imageThumb, fileCard,
  formatDuration,
} from '../media.js';
import { sha256Hex, resolveDuplicate } from '../media-tools.js';
import { openReportDialog } from '../report-center.js';
import { presenceDot, presenceBadge } from '../v10-ui.js';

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

/** A short line for a conversation row: the text, or the media label. */
const previewText = (message) => {
  const body = String(message.body || '').trim();
  const label = message.kind ? kindLabel(message.kind) : t('messages.attachment');
  const text = body || label;
  return message.mine ? `${t('messages.you')} ${text}` : text;
};

/** A short line for a quoted reply / pinned message. */
const messagePreview = (message) => {
  if (!message) return t('messages.replyGone');
  const body = String(message.body || '').trim();
  if (body) return excerpt(body);
  if (message.pollId) return t('poll.label');
  if (message.attachment) return kindLabel(message.attachment.kind);
  if (message.attachmentKind) return kindLabel(message.attachmentKind);
  return t('messages.attachment');
};

export async function renderMessages(mount, { id } = {}) {
  const savedMode = id === 'saved';
  const convId = id && !savedMode ? Number(id) : null;
  let unreadOnly = false;

  const wrap = el('div', { class: 'container wide' });
  mount.appendChild(wrap);

  // Lock the document while a conversation is open: the chat column fills the
  // viewport and `.bubbles` becomes the only scroll area. The router clears
  // this class on the next navigation.
  if (convId || savedMode) document.body.classList.add('chat-open');

  const layout = el('div', { class: `messages-layout${convId || savedMode ? ' split' : ''}` });
  const listPanel = el('div', { class: 'conv-panel frame' });
  const chatPanel = el('div', { class: 'chat-panel' });
  layout.append(listPanel, chatPanel);
  wrap.appendChild(layout);

  if (!state.conversations.length) await refreshConversations();
  if (!mount.isConnected) return;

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

  function archivedAvatar(size) {
    return el('span', { class: 'avatar is-fallback', style: { '--av-size': `${size}px` } }, icon('chat', 'sm'));
  }

  function convItem(conv) {
    const archived = !!conv.archived;
    const name = archived ? t('messages.savedChat') : authorName(conv.other);
    return el('button', {
      class: `conv-item${conv.id === convId ? ' active' : ''}${archived ? ' archived' : ''}`,
      type: 'button',
      onClick: () => navigate(`/messages/${conv.id}`),
    },
      archived ? archivedAvatar(48)
        : el('span', { class: 'avatar-presence-wrap' }, avatar(conv.other, 48), presenceDot(conv.other.presence)),
      el('div', { class: 'who' },
        el('span', { class: 'name' },
          el('span', { class: 'name-row' },
            conv.pinned ? el('span', { class: 'conv-pin-mark', title: t('messages.pinnedChat'), 'aria-label': t('messages.pinnedChat') }, icon('pin', 'sm')) : null,
            el('span', { text: name }),
            archived ? null : flowerBadge(conv.other),
            archived ? null : creatorBadge(conv.other),
            conv.muted ? el('span', {
              class: 'muted-mark',
              title: t('messages.mutedBadge'),
              'aria-label': t('messages.mutedBadge'),
            }, icon('volumeOff', 'sm')) : null,
          ),
          conv.unread ? el('span', { class: 'badge', text: formatNumber(conv.unread) }) : null,
        ),
        el('span', {
          class: 'last',
          text: conv.lastMessage
            ? previewText(conv.lastMessage)
            : (archived ? t('messages.archivedNote') : t('messages.sayHello')),
        }),
      ),
      el('span', { class: 'when', text: conv.lastMessage ? timeAgo(conv.lastMessage.createdAt) : '' }),
    );
  }

  function savedEntry() {
    return el('button', {
      class: `conv-item saved-entry${savedMode ? ' active' : ''}`,
      type: 'button',
      onClick: () => navigate('/messages/saved'),
    },
      el('span', { class: 'avatar is-fallback', style: { '--av-size': '48px' } }, icon('bookmark', 'sm')),
      el('div', { class: 'who' },
        el('span', { class: 'name' }, el('span', { class: 'name-row' }, el('span', { text: t('messages.savedMessages') }))),
        el('span', { class: 'last', text: t('messages.savedHint') }),
      ),
    );
  }

  function paintList() {
    clear(listPanel);
    listPanel.appendChild(el('div', { class: 'chat-head' },
      el('h2', { style: { fontSize: '.95rem' } }, icon('chat', 'sm'), ' ', t('messages.title')),
      el('div', { class: 'spacer', style: { marginInlineStart: 'auto' } }),
      el('button', {
        class: `btn sm${unreadOnly ? ' btn-primary' : ''}`, type: 'button',
        title: t('messages.unreadOnly'), 'aria-pressed': String(unreadOnly),
        onClick: () => { unreadOnly = !unreadOnly; paintList(); },
      }, icon('bell', 'sm'), t('messages.unread')),
      el('button', { class: 'btn sm', type: 'button', onClick: newConversation }, icon('messagePlus', 'sm'), t('action.new')),
    ));

    const list = el('div', { class: 'conv-list' });
    list.appendChild(savedEntry());
    const visible = state.conversations.filter((conv) => !conv.self && (!unreadOnly || conv.unread > 0));
    if (!visible.length) {
      list.appendChild(el('p', { class: 'muted', style: { padding: '1rem' }, text: unreadOnly ? t('messages.noUnread') : t('messages.empty') }));
    } else {
      for (const conv of visible) list.appendChild(convItem(conv));
    }
    listPanel.appendChild(list);
  }

  paintList();
  bindRoute('conversations', paintList);

  if (savedMode) {
    // Saved Messages is a real, private self-chat: it reuses the whole chat
    // UI. If it cannot be opened (offline), fall back to the legacy list.
    try {
      const { conversation } = await api.openSelfChat();
      await paintChat(conversation.id);
    } catch {
      await paintSaved();
    }
    return;
  }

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
      if (!mount.isConnected) return;
      document.body.classList.remove('chat-open');
      clear(chatPanel);
      chatPanel.appendChild(el('div', { class: 'frame', style: { padding: '1.5rem' } },
        el('p', { class: 'muted', text: error.message })));
      return;
    }

    if (!mount.isConnected) return;
    const conv = data.conversation;
    const archived = !!conv.archived;
    const isSelf = !!conv.self;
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

    const otherName = archived ? t('messages.savedChat') : authorName(conv.other);

    /* ---- attachment helpers ------------------------------------------- */

    /** Name to attribute a forwarded copy to. */
    function senderLabel(message) {
      if (message.forwardedFrom) return message.forwardedFrom;
      if (message.mine) return state.user?.displayName || state.user?.username || t('messages.you').replace(':', '');
      return otherName;
    }

    function openImageLightbox(attachment) {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' },
          el('h2', { text: attachment.name || t('messages.photo') }),
        ));
        box.appendChild(el('div', { class: 'lightbox' },
          el('img', { src: attachment.url, alt: attachment.name || t('messages.photo') }),
        ));
        box.appendChild(el('div', { class: 'modal-actions' },
          el('a', {
            class: 'btn btn-ghost', href: attachment.url, download: attachment.name || '',
            target: '_blank', rel: 'noopener',
          }, icon('download', 'sm'), t('messages.download')),
          el('button', { class: 'btn btn-primary', type: 'button', onClick: close }, t('action.close')),
        ));
      });
    }

    function attachmentNode(attachment) {
      if (!attachment) return null;
      switch (attachment.kind) {
        case 'image':
          return imageThumb(attachment, openImageLightbox);
        case 'video':
        case 'videoNote':
          return videoPlayer(attachment, { note: attachment.kind === 'videoNote' });
        case 'audio':
        case 'voice':
          return audioPlayer(attachment);
        default:
          return fileCard(attachment);
      }
    }

    /** Copy a message into another conversation, keeping the original author. */
    async function forwardMessage(message) {
      openUserPicker(async (user) => {
        try {
          const { conversation } = await api.openConversation(user.username);
          const attachment = message.attachment
            ? {
              key: String(message.attachment.url || '').replace(/^.*\/img\//, ''),
              kind: message.attachment.kind,
              name: message.attachment.name,
              mime: message.attachment.mime,
              size: message.attachment.size,
              width: message.attachment.width,
              height: message.attachment.height,
              duration: message.attachment.duration,
            }
            : undefined;
          await api.sendMessage(conversation.id, {
            body: message.body || '',
            attachment,
            forwardedFrom: senderLabel(message),
            forwardPollId: message.pollId || undefined,
          });
          toast(t('messages.forwarded'), 'success');
          refreshConversations();
        } catch (error) {
          toast(error.message || t('messages.forwardFailed'), 'error');
        }
      });
    }

    function downloadAttachment(attachment) {
      const link = document.createElement('a');
      link.href = attachment.url;
      link.download = attachment.name || '';
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
    }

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
          const seen = !isSelf && Number(conv.otherLastReadAt) > 0 && Number(conv.otherLastReadAt) >= newestMine.createdAt;
          status.textContent = isSelf ? '' : t(seen ? 'messages.seen' : 'messages.sent');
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
      const hasAttachment = !!message.attachment;
      const row = el('div', {
        class: `bubble-row${message.mine ? ' mine' : ''}${selectMode ? ' selecting' : ''}${selected.has(message.id) ? ' selected' : ''}${hasAttachment ? ' has-attachment' : ''}`,
      });
      row.dataset.id = String(message.id);

      const msg = el('div', { class: 'msg' });

      if (message.forwardedFrom) {
        msg.appendChild(el('span', { class: 'msg-forwarded' },
          icon('share', 'sm'),
          el('span', { text: t('messages.forwardedFrom', { name: message.forwardedFrom }) }),
        ));
      }

      // A message the owner saved from another chat keeps a pointer home. The
      // link is shown only while the source conversation is still known; the
      // server re-checks access on open, so a stale link can never leak.
      if (isSelf && message.savedFrom) {
        msg.appendChild(el('button', {
          class: 'msg-saved-from', type: 'button',
          onClick: (event) => {
            event.stopPropagation();
            if (message.savedFrom.conversationId) navigate(`/messages/${message.savedFrom.conversationId}`);
          },
        },
          icon('bookmark', 'sm'),
          el('span', { text: t('messages.savedFromChat') }),
        ));
      }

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
            text: original ? messagePreview(original) : t('messages.replyGone'),
          }),
        ));
      }

      const media = attachmentNode(message.attachment);
      if (media) msg.appendChild(media);

      if (message.pollId) msg.appendChild(pollWidget(message.pollId).node);

      const body = String(message.body || '');
      if (body.trim()) {
        const previews = !archived && !message.previewDisabled && state.user?.linkPreviews !== false;
        msg.appendChild(el('span', { class: 'msg-text', dir: 'auto' }, renderRichText(body, { previews })));
      }
      if (message.editedAt) msg.appendChild(el('span', { class: 'msg-edited', text: t('messages.edited') }));

      const reactions = reactionBar(message);
      if (reactions) msg.appendChild(reactions);

      msg.appendChild(el('span', { class: 'stamp' },
        el('span', { class: 'stamp-time', text: clockTime(message.createdAt) }),
        message.mine && !archived ? el('span', { class: 'msg-status' }) : null,
      ));

      if (!archived) {
        const menu = el('button', { class: 'msg-menu', type: 'button', 'aria-label': t('messages.actions') }, icon('dots', 'sm'));
        menu.addEventListener('click', (event) => {
          event.stopPropagation();
          if (!selectMode) openSheet(message);
        });
        row.append(msg, menu);
      } else {
        row.append(msg);
      }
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
          el('span', { class: 'reply-quote-text', text: messagePreview(repliedTo) }),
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
        if (String(message.body || '').trim()) {
          sheet.appendChild(item(t('messages.copy'), 'copy', false, async () => {
            const ok = await copyText(message.body);
            toast(t(ok ? 'messages.copied' : 'messages.copyFailed'), ok ? 'success' : 'error');
          }));
        }
        sheet.appendChild(item(t('messages.forward'), 'share', false, () => forwardMessage(message)));
        sheet.appendChild(item(t('messages.saveToSaved'), 'bookmark', false, () => saveToSaved(message)));
        if (message.attachment) {
          sheet.appendChild(item(t('messages.download'), 'download', false, () => downloadAttachment(message.attachment)));
        }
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
        if (!message.mine) {
          sheet.appendChild(item(t('report.thisMessage'), 'flag', true, () => {
            openReportDialog({
              targetType: 'message', targetId: message.id,
              label: typeof message.body === 'string' ? message.body.trim().slice(0, 100) : '',
            });
          }));
        }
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

    async function saveToSaved(message) {
      try {
        const { item, duplicate } = await api.saveMessage(message.id);
        toast(t(duplicate ? 'messages.alreadySaved' : 'messages.savedToSaved'), 'success');
        return item;
      } catch (error) {
        toast(error.message, 'error');
        return null;
      }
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

    async function bulkSave() {
      if (!selected.size) return;
      let saved = 0;
      for (const id of [...selected]) {
        if (!messagesById.has(id)) continue;
        try { await api.saveMessage(id); saved += 1; } catch { /* skip unavailable */ }
      }
      setSelectMode(false);
      toast(t('messages.savedMany', { count: formatNumber(saved) }), saved ? 'success' : 'error');
    }

    async function bulkCopy() {
      const text = [...selected]
        .map((id) => (messagesById.get(id) || {}).body || '')
        .filter(Boolean)
        .join('\n');
      if (!text) { toast(t('messages.copyFailed'), 'error'); return; }
      const ok = await copyText(text);
      toast(t(ok ? 'messages.copied' : 'messages.copyFailed'), ok ? 'success' : 'error');
      setSelectMode(false);
    }

    async function bulkForward() {
      if (!selected.size) return;
      const chosen = [...selected].map((id) => messagesById.get(id)).filter(Boolean);
      if (!chosen.length) return;
      openUserPicker(async (user) => {
        try {
          const { conversation } = await api.openConversation(user.username);
          for (const message of chosen) {
            const attachment = message.attachment
              ? {
                key: String(message.attachment.url || '').replace(/^.*\/img\//, ''),
                kind: message.attachment.kind,
                name: message.attachment.name,
                mime: message.attachment.mime,
                size: message.attachment.size,
                width: message.attachment.width,
                height: message.attachment.height,
                duration: message.attachment.duration,
              }
              : undefined;
            await api.sendMessage(conversation.id, {
              body: message.body || '',
              attachment,
              forwardedFrom: senderLabel(message),
            });
          }
          setSelectMode(false);
          refreshConversations();
          toast(t('messages.forwarded'), 'success');
        } catch (error) {
          toast(error.message || t('messages.forwardFailed'), 'error');
        }
      });
    }

    selectBar.append(
      selectCount,
      el('div', { class: 'spacer', style: { marginInlineStart: 'auto' } }),
      el('button', { class: 'btn sm', type: 'button', onClick: () => setSelectMode(false) }, t('action.cancel')),
      el('button', { class: 'btn sm', type: 'button', onClick: bulkForward }, icon('share', 'sm'), t('messages.forward')),
      el('button', { class: 'btn sm', type: 'button', onClick: bulkSave }, icon('bookmark', 'sm'), t('messages.saveToSaved')),
      el('button', { class: 'btn sm', type: 'button', onClick: bulkCopy }, icon('copy', 'sm'), t('messages.copy')),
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
          el('span', { class: 'pinned-item-who name-row' }, el('span', { text: authorName(item.sender) }), flowerBadge(item.sender)),
          el('span', { class: 'pinned-item-text', text: messagePreview({ body: item.body, attachmentKind: item.attachmentKind }) }),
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
      if (isSelf) return;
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

    let muted = !!conv.muted;
    let chatPinned = !!conv.pinned;

    const mutedNote = el('span', {
      class: 'muted-note', title: t('messages.mutedBadge'), 'aria-label': t('messages.mutedBadge'),
      style: { display: muted ? '' : 'none' },
    }, icon('volumeOff', 'sm'));

    const menuBtn = el('button', {
      class: 'icon-btn plain', type: 'button',
      'aria-label': t('messages.chatMenu'), title: t('messages.chatMenu'),
    }, icon('dots'));
    menuBtn.addEventListener('click', () => openChatMenu());

    const whoEl = archived
      ? el('span', { class: 'who' },
          el('span', { class: 'name name-row' }, el('span', { text: t('messages.savedChat') })),
          el('span', { class: 'handle', text: t('messages.archivedNote') }),
        )
      : isSelf
        ? el('span', { class: 'who' },
            el('span', { class: 'name name-row' },
              icon('bookmark', 'sm'),
              el('span', { text: t('messages.savedMessages') }),
            ),
            el('span', { class: 'handle', text: t('messages.savedHint') }),
          )
        : el('a', { class: 'who', href: `#/u/${encodeURIComponent(conv.other.username)}` },
            el('span', { class: 'name name-row' },
              el('span', { text: otherName }),
              flowerBadge(conv.other),
              creatorBadge(conv.other),
              mutedNote,
            ),
            el('span', { class: 'handle', text: `@${conv.other.username}` }),
            presenceBadge(conv.other.presence),
          );

    const head = el('div', { class: 'chat-head' },
      el('button', { class: 'icon-btn plain chat-back', type: 'button', 'aria-label': t('messages.back'), onClick: () => navigate('/messages') }, icon('back')),
      isSelf ? avatar(state.user, 40) : (archived ? archivedAvatar(40) : avatar(conv.other, 40)),
      whoEl,
      (archived || isSelf) ? null : typingEl,
      el('div', { class: 'spacer', style: { marginInlineStart: 'auto' } }),
      archived ? null : el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('messages.searchInChat'), title: t('messages.searchInChat'), onClick: () => openChatSearch() }, icon('search')),
      archived ? null : el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('messages.select'), title: t('messages.select'), onClick: () => setSelectMode(!selectMode) }, icon('select')),
      (archived || isSelf) ? null : menuBtn,
    );

    /* ---- chat options menu -------------------------------------------- */

    function openChatMenu() {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('messages.chatMenu') })));
        const sheet = el('div', { class: 'sheet' });
        const item = (label, iconName, danger, onClick) => el('button', {
          class: `sheet-item${danger ? ' danger' : ''}`, type: 'button',
          onClick: () => { close(); onClick(); },
        }, icon(iconName, 'sm'), el('span', { text: label }));

        if (!isSelf) {
          sheet.appendChild(item(
            muted ? t('messages.unmuteChat') : t('messages.muteChat'),
            muted ? 'volume' : 'volumeOff',
            false,
            () => toggleChatMute(),
          ));
          sheet.appendChild(item(
            chatPinned ? t('messages.unpinChat') : t('messages.pinChat'),
            'pin',
            false,
            () => toggleChatPin(),
          ));
        }
        sheet.appendChild(item(t('messages.searchInChat'), 'search', false, () => openChatSearch()));
        sheet.appendChild(item(t('messages.mediaGallery'), 'image', false, () => openMediaGallery()));
        sheet.appendChild(item(
          t('messages.select'),
          'select',
          false,
          () => setSelectMode(true),
        ));
        if (!isSelf) {
          sheet.appendChild(item(
            t('messages.deleteChat'),
            'trash',
            true,
            () => removeConversation(),
          ));
        }
        box.appendChild(sheet);
      });
    }

    async function toggleChatMute() {
      const next = !muted;
      try {
        if (next) await api.muteConversation(targetId);
        else await api.unmuteConversation(targetId);
        muted = next;
        conv.muted = next;
        mutedNote.style.display = muted ? '' : 'none';
        const cached = state.conversations.find((item) => item.id === targetId);
        if (cached) cached.muted = next;
        paintList();
        toast(t(next ? 'messages.mutedToast' : 'messages.unmutedToast', { name: conv.other.username }), 'success');
      } catch (error) {
        toast(error.message || t('messages.muteFailed'), 'error');
      }
    }

    async function toggleChatPin() {
      try {
        if (chatPinned) await api.unpinChat(targetId);
        else await api.pinChat(targetId);
        chatPinned = !chatPinned;
        conv.pinned = chatPinned;
        const cached = state.conversations.find((item) => item.id === targetId);
        if (cached) cached.pinned = chatPinned;
        await refreshConversations();
        paintList();
        toast(t(chatPinned ? 'messages.pinnedChatToast' : 'messages.unpinnedChatToast'), 'success');
      } catch (error) {
        toast(error.message, 'error');
      }
    }

    async function focusMessage(messageId) {
      if (messagesById.has(messageId)) { jumpTo(messageId); return; }
      try {
        const data = await api.messages(targetId, { before: messageId + 1, limit: 50 });
        clear(bubbles);
        messagesById.clear();
        nodesById.clear();
        selected.clear();
        lastId = 0;
        lastDay = '';
        for (const message of data.messages || []) append(message, false);
        requestAnimationFrame(() => jumpTo(messageId));
      } catch (error) {
        toast(error.message, 'error');
      }
    }

    function highlight(text, query) {
      const source = String(text || '');
      const needle = String(query || '').trim();
      const fragment = document.createDocumentFragment();
      if (!needle) { fragment.appendChild(document.createTextNode(source)); return fragment; }
      const lower = source.toLowerCase();
      const target = needle.toLowerCase();
      let index = 0;
      while (index < source.length) {
        const at = lower.indexOf(target, index);
        if (at < 0) { fragment.appendChild(document.createTextNode(source.slice(index))); break; }
        if (at > index) fragment.appendChild(document.createTextNode(source.slice(index, at)));
        fragment.appendChild(el('mark', { text: source.slice(at, at + needle.length) }));
        index = at + needle.length;
      }
      return fragment;
    }

    function openChatSearch() {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' },
          el('h2', {}, icon('search', 'sm'), ' ', t('messages.searchInChat')),
          el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close'))));
        const input = el('input', {
          type: 'search', placeholder: t('messages.searchPlaceholder'),
          'aria-label': t('messages.searchInChat'), autocomplete: 'off',
        });
        const results = el('div', { class: 'search-results' });
        box.appendChild(el('div', { class: 'search-panel' },
          el('div', { class: 'search-field' }, icon('search'), input), results));

        let timer = null;
        let latest = 0;
        const hint = () => results.replaceChildren(el('p', { class: 'muted', text: t('messages.searchHint') }));
        const run = async () => {
          const q = input.value.trim();
          const token = ++latest;
          if (!q) { hint(); return; }
          results.replaceChildren(spinner());
          try {
            const { results: rows } = await api.searchMessages(targetId, q);
            if (token !== latest) return;
            results.replaceChildren();
            if (!rows.length) {
              results.appendChild(el('p', { class: 'muted', text: t('messages.searchNoResults') }));
              return;
            }
            for (const row of rows) {
              const label = row.body || (row.attachmentName
                ? t('messages.attachmentNamed', { name: row.attachmentName })
                : t('messages.attachment'));
              results.appendChild(el('button', {
                class: 'search-result', type: 'button',
                onClick: () => { close(); focusMessage(row.id); },
              },
                el('span', { class: 'meta' },
                  el('span', { class: 'name-row' }, el('span', { text: row.sender.displayName || row.sender.username }), flowerBadge(row.sender)),
                  el('span', { text: timeAgo(row.createdAt) }),
                ),
                el('span', { class: 'msg-text', dir: 'auto' }, highlight(label, q)),
              ));
            }
          } catch (error) {
            if (token !== latest) return;
            results.replaceChildren(el('p', { class: 'muted', text: error.message }));
          }
        };
        input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 220); });
        hint();
        setTimeout(() => input.focus(), 0);
      });
    }

    function openMediaGallery() {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' },
          el('h2', {}, icon('image', 'sm'), ' ', t('messages.mediaGallery')),
          el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close'))));
        const tabs = el('div', { class: 'media-tabs' });
        const grid = el('div', { class: 'media-grid' });
        box.appendChild(el('div', { class: 'media-gallery' }, tabs, grid));

        const load = async (kind) => {
          for (const btn of tabs.children) btn.classList.toggle('btn-primary', btn.dataset.kind === kind);
          grid.replaceChildren(spinner());
          try {
            const { items } = await api.conversationMedia(targetId, kind);
            grid.replaceChildren();
            if (!items.length) { grid.appendChild(el('p', { class: 'muted', text: t('messages.noMedia') })); return; }
            for (const item of items) {
              const attachment = item.attachment;
              const cell = el('button', {
                class: 'media-cell', type: 'button', title: attachment ? (attachment.name || '') : excerpt(item.body),
                onClick: () => { close(); focusMessage(item.messageId); },
              });
              if (kind === 'link') {
                cell.appendChild(el('span', { class: 'media-file' }, icon('link', 'sm'), ' ', excerpt(item.body, 60)));
              } else if (attachment && attachment.kind === 'image') {
                cell.appendChild(el('img', { src: attachment.url, alt: attachment.name || '', loading: 'lazy' }));
              } else if (attachment && (attachment.kind === 'video' || attachment.kind === 'videoNote')) {
                cell.appendChild(el('span', { class: 'media-file' }, icon('video', 'sm')));
              } else if (attachment && (attachment.kind === 'audio' || attachment.kind === 'voice')) {
                cell.appendChild(el('span', { class: 'media-file' }, icon('music', 'sm')));
              } else {
                cell.appendChild(el('span', { class: 'media-file', text: attachment ? (attachment.name || t('messages.attachment')) : t('messages.attachment') }));
              }
              grid.appendChild(cell);
            }
          } catch (error) {
            grid.replaceChildren(el('p', { class: 'muted', text: error.message }));
          }
        };
        for (const [kind, key] of [['image', 'messages.photos'], ['video', 'messages.videos'], ['audio', 'messages.audioTab'], ['file', 'messages.documents'], ['link', 'messages.links']]) {
          tabs.appendChild(el('button', {
            class: 'btn sm', type: 'button', 'data-kind': kind, onClick: () => load(kind),
          }, t(key)));
        }
        load('image');
      });
    }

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

    /* ---- drafts, mention autocomplete, preview toggle ----------------- */

    const draftKey = state.user ? `twenty_draft_${state.user.id}_${targetId}` : null;
    const saveDraft = () => {
      if (!draftKey) return;
      try {
        if (input.value) localStorage.setItem(draftKey, input.value);
        else localStorage.removeItem(draftKey);
      } catch { /* storage may be blocked */ }
    };
    const clearDraft = () => {
      if (!draftKey) return;
      try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
    };
    if (!archived && draftKey) {
      try {
        const saved = localStorage.getItem(draftKey);
        if (saved) { input.value = saved; grow(); }
      } catch { /* ignore */ }
    }

    const mentionMenu = el('div', { class: 'mention-menu', style: { display: 'none' } });
    let mention = null;
    let mentionTimerId = null;
    let mentionGeneration = 0;
    const closeMention = () => {
      ++mentionGeneration;
      clearTimeout(mentionTimerId);
      mention = null;
      mentionMenu.style.display = 'none';
      mentionMenu.replaceChildren();
    };
    const paintMention = () => {
      mentionMenu.replaceChildren();
      if (!mention || !mention.users.length) { mentionMenu.style.display = 'none'; return; }
      mentionMenu.style.display = '';
      mention.users.forEach((candidate, index) => {
        const option = el('button', {
          class: `mention-option${index === mention.index ? ' active' : ''}`,
          type: 'button',
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => insertMention(candidate),
        },
          avatar(candidate, 26),
          el('span', { class: 'who' },
            el('span', { class: 'name-row' }, el('span', { text: authorName(candidate) }), flowerBadge(candidate)),
            el('span', { class: 'handle', text: `@${candidate.username}` }),
          ),
        );
        mentionMenu.appendChild(option);
      });
    };
    const insertMention = (candidate) => {
      if (!mention) return;
      const caret = input.selectionStart ?? input.value.length;
      const head = input.value.slice(0, mention.start);
      const tail = input.value.slice(caret);
      const inserted = `@${candidate.username} `;
      input.value = head + inserted + tail;
      const position = (head + inserted).length;
      input.setSelectionRange(position, position);
      closeMention();
      saveDraft();
      onInputChange();
      grow();
      input.focus();
    };
    const detectMention = () => {
      if (isSelf) { closeMention(); return; }
      const caret = input.selectionStart ?? input.value.length;
      const before = input.value.slice(0, caret);
      const match = /(^|[\s\n])@([A-Za-z0-9_]{0,20})$/.exec(before);
      if (!match) { closeMention(); return; }
      const start = match.index + match[1].length;
      const query = match[2];
      const token = ++mentionGeneration;
      clearTimeout(mentionTimerId);
      mentionTimerId = setTimeout(async () => {
        try {
          const { users } = await api.searchUsers(query);
          if (token !== mentionGeneration || !mount.isConnected) return;
          const list = (users || []).filter((user) => user.id !== state.user?.id).slice(0, 6);
          if (!list.length) { closeMention(); return; }
          mention = { start, index: 0, users: list };
          paintMention();
        } catch {
          if (token !== mentionGeneration || !mount.isConnected) return;
          closeMention();
        }
      }, 180);
    };
    input.addEventListener('keydown', (event) => {
      if (!mention) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        mention.index = (mention.index + 1) % mention.users.length;
        paintMention();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        mention.index = (mention.index - 1 + mention.users.length) % mention.users.length;
        paintMention();
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        event.stopImmediatePropagation();
        insertMention(mention.users[mention.index]);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        closeMention();
      }
    });

    let previewDisabledNext = false;
    const previewBtn = el('button', {
      class: 'icon-btn plain composer-tool', type: 'button',
      'aria-label': t('messages.linkPreviewToggle'), title: t('messages.linkPreviewToggle'),
    }, icon('eye', 'sm'));
    previewBtn.addEventListener('click', () => {
      previewDisabledNext = !previewDisabledNext;
      previewBtn.classList.toggle('active', previewDisabledNext);
      previewBtn.replaceChildren(icon(previewDisabledNext ? 'eyeOff' : 'eye', 'sm'));
      previewBtn.setAttribute('aria-pressed', String(previewDisabledNext));
    });

    /* ---- attachment picker + preview ---------------------------------- */

    function compressionMessage(error, kind) {
      if (!error) return t('messages.uploadFailed');
      if (error.name === 'AbortError') return '';
      if (error.code === 'document') return t('messages.cannotCompress');
      if (error.code === 'unsupported') return t('messages.compressionUnsupported');
      return t('messages.compressionFailed');
    }

    async function sendPrepared(prepared, { caption, signal, onProgress, reuseKey }) {
      let uploaded;
      if (reuseKey) {
        // Reuse an already-stored copy owned by this account: no second upload,
        // no extra bytes. The server re-derives the real size and type.
        uploaded = { key: reuseKey, mime: prepared.blob.type || '', size: prepared.blob.size };
      } else {
        uploaded = await uploadBlob(
          prepared.blob,
          { kind: prepared.kind, name: prepared.name },
          { onProgress, signal },
        );
      }
      const { message } = await api.sendMessage(targetId, {
        body: caption || '',
        replyTo: repliedTo ? repliedTo.id : undefined,
        attachment: {
          key: uploaded.key,
          kind: prepared.kind,
          name: prepared.name,
          mime: uploaded.mime,
          size: uploaded.size,
          width: prepared.width || null,
          height: prepared.height || null,
          duration: prepared.duration || null,
        },
      });
      repliedTo = null;
      paintReplyBar();
      append(message);
      refreshConversations();
      return message;
    }

    function openAttachmentFlow(file) {
      if (!file) return;
      const kind = kindFromFile(file);
      const objectUrl = URL.createObjectURL(file);
      let prepared = null;
      let controller = null;
      let busy = false;

      openModal((box, close) => {
        const preview = el('div', { class: 'attach-preview' });
        if (kind === 'image') {
          preview.appendChild(el('img', { src: objectUrl, alt: file.name || '' }));
        } else if (kind === 'video') {
          preview.appendChild(el('video', { src: objectUrl, controls: true, playsInline: true, preload: 'metadata' }));
        } else if (kind === 'audio') {
          preview.appendChild(el('audio', { src: objectUrl, controls: true, preload: 'metadata' }));
        } else {
          preview.appendChild(el('div', { class: 'attach-file' },
            el('span', { class: 'attach-file-icon' }, icon('file')),
            el('span', { class: 'attach-file-name', text: file.name || t('messages.file') }),
          ));
        }

        const name = el('p', { class: 'attach-name', text: file.name || t('messages.file') });
        const sizeLine = el('p', { class: 'attach-size', text: formatBytes(file.size) });
        const status = el('p', { class: 'attach-status' });
        const bar = el('span', { class: 'attach-bar' });
        const progress = el('div', { class: 'attach-progress', style: { display: 'none' } }, bar);
        const caption = el('textarea', {
          class: 'content-input attach-caption', rows: '1', maxlength: '2000',
          placeholder: t('messages.caption'), dir: 'auto',
        });

        const compress = el('button', { class: 'btn btn-ghost', type: 'button' },
          icon('sparkle', 'sm'), t('messages.compress'));
        const cancel = el('button', { class: 'btn btn-ghost', type: 'button' }, t('action.cancel'));
        const send = el('button', { class: 'btn btn-primary', type: 'button' }, icon('send', 'sm'), t('messages.sendRecording'));

        const setBusy = (value, phase) => {
          busy = value;
          send.disabled = value || send.dataset.enabled !== '1';
          compress.disabled = value;
          cancel.textContent = value && phase ? t('action.cancel') : t('action.cancel');
          progress.style.display = value && phase ? '' : 'none';
          if (!value) bar.style.width = '0%';
        };
        const showProgress = (ratio) => {
          bar.style.width = `${Math.max(0, Math.min(100, Math.round(ratio * 100)))}%`;
        };
        const enableSend = (on) => {
          send.dataset.enabled = on ? '1' : '0';
          send.disabled = !on || busy;
        };

        box.appendChild(el('div', { class: 'modal-head' },
          el('h2', { text: kindLabel(kind) }),
        ));
        box.append(preview, name, sizeLine, status, progress, el('div', { class: 'field' }, caption));

        if (file.size <= MAX_ATTACHMENT_BYTES) {
          status.textContent = t('messages.readyToSend');
          compress.style.display = 'none';
          enableSend(true);
        } else if (kind === 'file') {
          status.textContent = t('messages.cannotCompress');
          enableSend(false);
          compress.style.display = 'none';
        } else {
          const hint = kind === 'image' ? 'messages.compressImage'
            : kind === 'video' ? 'messages.compressVideo' : 'messages.compressAudio';
          status.textContent = t(hint, { size: formatBytes(file.size) });
          enableSend(false);
        }

        compress.addEventListener('click', async () => {
          if (busy) return;
          controller = new AbortController();
          setBusy(true, 'compress');
          status.textContent = t('messages.compressing');
          try {
            const result = await prepareAttachment(file, {
              compress: true,
              signal: controller.signal,
              onProgress: (event) => showProgress(event.ratio || 0),
            });
            if (result.blob.size > MAX_ATTACHMENT_BYTES) throw new CompressionError('failed');
            prepared = result;
            sizeLine.textContent = `${formatBytes(result.blob.size)} · ${t('messages.compressedTo', { size: formatBytes(file.size) })}`;
            status.textContent = result.note === 'gif'
              ? `${t('messages.readyToSend')} ${t('messages.gifNote')}`
              : t('messages.readyToSend');
            compress.style.display = 'none';
            enableSend(true);
          } catch (error) {
            if (error.name !== 'AbortError') status.textContent = compressionMessage(error, kind);
            compress.style.display = '';
          } finally {
            controller = null;
            setBusy(false);
          }
        });

        send.addEventListener('click', async () => {
          if (busy || send.dataset.enabled !== '1') return;
          controller = new AbortController();
          setBusy(true, 'upload');
          status.textContent = t('messages.uploading');
          try {
            if (!prepared) prepared = await prepareAttachment(file, { compress: false });
            if (prepared.blob.size > MAX_ATTACHMENT_BYTES) throw new CompressionError('needsCompression');
            // Offer to reuse a copy this account already stored for an identical
            // file, before spending bandwidth on a fresh upload.
            let reuseKey = '';
            const hash = await sha256Hex(prepared.blob);
            if (/^[0-9a-f]{64}$/.test(hash)) {
              const decision = await resolveDuplicate(hash);
              if (decision.action === 'cancel') { status.textContent = ''; return; }
              if (decision.action === 'reuse' && decision.key) reuseKey = decision.key;
            }
            status.textContent = reuseKey ? t('dup.useExisting') : t('messages.uploading');
            await sendPrepared(prepared, {
              caption: caption.value.trim(),
              signal: controller.signal,
              onProgress: (ratio) => showProgress(ratio),
              reuseKey,
            });
            close();
            toast(t('messages.attachmentSent'), 'success');
          } catch (error) {
            if (error.name !== 'AbortError') {
              status.textContent = error.code ? compressionMessage(error, kind) : (error.message || t('messages.uploadFailed'));
              enableSend(true);
            }
          } finally {
            controller = null;
            setBusy(false);
          }
        });

        cancel.addEventListener('click', () => {
          controller?.abort();
          close();
        });

        box.appendChild(el('div', { class: 'modal-actions' }, cancel, compress, send));
      }, { onClose: () => {
        controller?.abort();
        URL.revokeObjectURL(objectUrl);
      } });
    }

    const fileInputs = {};
    function pickFile(kind) {
      const inputEl = fileInputs[kind] || (() => {
        const node = el('input', { type: 'file', style: { display: 'none' } });
        node.addEventListener('change', () => {
          const file = node.files && node.files[0];
          node.value = '';
          if (file) openAttachmentFlow(file);
        });
        chatPanel.appendChild(node);
        fileInputs[kind] = node;
        return node;
      })();
      inputEl.accept = kind === 'image' ? 'image/*'
        : kind === 'video' ? 'video/*'
          : kind === 'audio' ? 'audio/*'
            : '*/*';
      inputEl.click();
    }

    /* ---- voice recording ---------------------------------------------- */

    const recordBar = el('div', { class: 'record-bar', style: { display: 'none' } });
    const recWave = el('canvas', { class: 'record-wave', 'aria-hidden': 'true' });
    const recTime = el('span', { class: 'record-time', text: '0:00' });
    const recHint = el('span', { class: 'record-hint', text: t('messages.recordingHint') });
    const recCancel = el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.cancel'), title: t('action.cancel') }, icon('close', 'sm'));
    const recStop = el('button', { class: 'btn btn-primary sm record-stop', type: 'button' }, icon('stop', 'sm'), t('messages.stop'));
    const recDot = el('span', { class: 'record-dot', 'aria-hidden': 'true' });
    const recMic = el('span', { class: 'record-mic', 'aria-hidden': 'true' }, icon('mic', 'sm'));
    const recLabel = el('span', { class: 'record-rec', text: 'REC' });
    recordBar.append(
      el('div', { class: 'record-live' }, recMic, recDot, recLabel, recTime, recWave),
      recHint,
      el('div', { class: 'record-actions' }, recCancel, recStop),
    );

    let voice = null;
    let voiceStarting = false;
    let voiceRAF = 0;
    let voiceTimer = 0;
    let voiceLevels = [];

    function paintRecordTimer() {
      if (voice) recTime.textContent = formatDuration(voice.elapsed());
    }

    function paintWave() {
      voiceRAF = 0;
      if (!voice) return;
      const dpr = window.devicePixelRatio || 1;
      const width = recWave.clientWidth || 140;
      const height = recWave.clientHeight || 34;
      if (recWave.width !== Math.round(width * dpr) || recWave.height !== Math.round(height * dpr)) {
        recWave.width = Math.round(width * dpr);
        recWave.height = Math.round(height * dpr);
      }
      const context = recWave.getContext('2d');
      if (context) {
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        context.clearRect(0, 0, width, height);
        voiceLevels.push(voice.level());
        if (voiceLevels.length > 44) voiceLevels.shift();
        const slot = width / 44;
        context.fillStyle = getComputedStyle(recWave).color || '#888';
        // Draw each sample as a stack of 4px blocks so the live waveform keeps
        // the same crisp pixel grid as the voice player.
        voiceLevels.forEach((level, index) => {
          const blocks = Math.max(1, Math.round((level * height * 0.92) / 4));
          const x = Math.round(index * slot);
          const barWidth = Math.max(2, Math.round(slot) - 2);
          const top = Math.round((height - blocks * 4) / 2);
          for (let block = 0; block < blocks; block += 1) {
            context.fillRect(x, top + block * 4, barWidth, 3);
          }
        });
      }
      voiceRAF = requestAnimationFrame(paintWave);
    }

    async function startVoice() {
      if (voice || voiceStarting) return;
      voiceStarting = true;
      const recorder = new VoiceRecorder();
      try {
        await recorder.start();
      } catch (error) {
        voiceStarting = false;
        const message = error.code === 'denied' ? t('messages.micDenied')
          : error.code === 'unsupported' ? t('messages.micUnsupported')
            : t('messages.micUnsupported');
        toast(message, 'error');
        return;
      }
      voiceStarting = false;
      if (!document.body.contains(chatPanel)) { recorder.cancel(); return; }
      voice = recorder;
      voiceLevels = [];
      recordBar.style.display = '';
      form.style.display = 'none';
      recHint.textContent = t('messages.recordingHint');
      paintRecordTimer();
      voiceTimer = setInterval(paintRecordTimer, 200);
      cancelAnimationFrame(voiceRAF);
      paintWave();
    }

    function cleanupVoiceUi() {
      clearInterval(voiceTimer);
      voiceTimer = 0;
      cancelAnimationFrame(voiceRAF);
      voiceRAF = 0;
      voiceLevels = [];
      recordBar.style.display = 'none';
      form.style.display = '';
    }

    function cancelVoice() {
      if (voice) voice.cancel();
      voice = null;
      cleanupVoiceUi();
    }

    async function stopVoice() {
      if (!voice) return;
      const recorder = voice;
      voice = null;
      cleanupVoiceUi();
      let result = null;
      try { result = await recorder.stop(); } catch { result = null; }
      if (!result || !mount.isConnected) return;
      if (result.duration < 0.8) {
        toast(t('messages.tooShort'), 'error');
        return;
      }
      openVoicePreview(result);
    }

    recCancel.addEventListener('click', cancelVoice);
    recStop.addEventListener('click', stopVoice);

    /** Shared preview/send step for recorded voice notes and video notes. */
    function openRecordedPreview(recording, kind) {
      const url = URL.createObjectURL(recording.blob);
      openModal((box, close) => {
        let controller = null;
        let busy = false;
        const status = el('p', { class: 'attach-status', text: formatDuration(recording.duration) });
        const bar = el('span', { class: 'attach-bar' });
        const progress = el('div', { class: 'attach-progress', style: { display: 'none' } }, bar);
        const cancel = el('button', { class: 'btn btn-ghost', type: 'button' }, t('action.cancel'));
        const send = el('button', { class: 'btn btn-primary', type: 'button' }, icon('send', 'sm'), t('messages.sendRecording'));

        const preview = el('div', { class: 'attach-preview' });
        if (kind === 'videoNote') {
          preview.appendChild(el('video', { src: url, controls: true, playsInline: true, preload: 'metadata' }));
        } else {
          preview.appendChild(el('audio', { src: url, controls: true, preload: 'metadata' }));
        }

        box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: kindLabel(kind) })));
        box.append(preview, status, progress);

        send.addEventListener('click', async () => {
          if (busy) return;
          if (recording.blob.size > MAX_ATTACHMENT_BYTES) {
            status.textContent = t('messages.attachmentTooLarge');
            return;
          }
          busy = true;
          send.disabled = true;
          cancel.disabled = true;
          controller = new AbortController();
          status.textContent = t('messages.uploading');
          progress.style.display = '';
          try {
            const uploaded = await uploadBlob(
              recording.blob,
              { kind, name: recording.name },
              { signal: controller.signal, onProgress: (ratio) => { bar.style.width = `${Math.round(ratio * 100)}%`; } },
            );
            const { message } = await api.sendMessage(targetId, {
              body: '',
              replyTo: repliedTo ? repliedTo.id : undefined,
              attachment: {
                key: uploaded.key,
                kind,
                name: recording.name,
                mime: uploaded.mime,
                size: uploaded.size,
                width: null,
                height: null,
                duration: Math.round(recording.duration),
              },
            });
            repliedTo = null;
            paintReplyBar();
            append(message);
            refreshConversations();
            close();
            toast(t('messages.attachmentSent'), 'success');
          } catch (error) {
            if (error.name !== 'AbortError') status.textContent = error.message || t('messages.uploadFailed');
            send.disabled = false;
            cancel.disabled = false;
          } finally {
            busy = false;
            controller = null;
          }
        });
        cancel.addEventListener('click', () => { controller?.abort(); close(); });
        box.appendChild(el('div', { class: 'modal-actions' }, cancel, send));
      }, { onClose: () => URL.revokeObjectURL(url) });
    }

    function openVoicePreview(recording) {
      openRecordedPreview(recording, 'voice');
    }

    /* ---- video message ------------------------------------------------ */

    function openVideoMessage() {
      const recorder = new VideoRecorder();
      let resultUrl = null;
      openModal((box, close) => {
        const video = el('video', { class: 'recorder-video', playsInline: true, muted: true });
        const status = el('p', { class: 'attach-status', text: t('messages.videoHint') });
        const timer = el('span', { class: 'record-time', text: '0:00' });
        const switchBtn = el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('messages.switchCamera'), title: t('messages.switchCamera') }, icon('switchCamera', 'sm'));
        const recordBtn = el('button', { class: 'btn btn-primary', type: 'button', disabled: true }, icon('camera', 'sm'), t('messages.startRecording'));
        const cancel = el('button', { class: 'btn btn-ghost', type: 'button' }, t('action.cancel'));
        let recording = false;
        let result = null;
        let timerId = 0;
        let tick = 0;
        let ready = false;
        let previewActions = null;

        const paintControls = () => {
          switchBtn.disabled = !ready || (recording && !recorder.canSwitchDuringRecording);
          recordBtn.disabled = !ready;
          recordBtn.replaceChildren(
            icon(recording ? 'stop' : 'camera', 'sm'),
            recording ? t('messages.stopRecording') : t('messages.startRecording'),
          );
          recordBtn.classList.toggle('btn-danger', recording);
          recordBtn.classList.toggle('btn-primary', !recording);
        };

        const cameraLabel = () => t(recorder.facing === 'user' ? 'messages.frontCamera' : 'messages.rearCamera');
        const readyStatus = () => `${cameraLabel()} · ${t('messages.videoHint')}`;

        const begin = async () => {
          ready = false;
          paintControls();
          status.textContent = t('messages.videoHint');
          try {
            await recorder.start(video);
            ready = true;
            status.textContent = readyStatus();
          } catch (error) {
            if (error.code === 'cancelled') return;
            status.textContent = error.code === 'denied' ? t('messages.cameraDenied') : t('messages.cameraUnsupported');
          }
          paintControls();
        };

        const stop = async () => {
          if (!recording) return;
          recording = false;
          clearInterval(timerId);
          const recorded = await recorder.stop();
          if (!recorded) { paintControls(); return; }
          result = recorded;
          resultUrl = URL.createObjectURL(recorded.blob);
          // The file itself was composed mirrored, so the preview must not
          // apply the selfie mirror again.
          video.classList.remove('is-mirrored');
          video.srcObject = null;
          video.src = resultUrl;
          video.controls = true;
          video.muted = false;
          status.textContent = `${t('messages.preview')} · ${formatDuration(recorded.duration)}`;
          switchBtn.style.display = 'none';
          recordBtn.style.display = 'none';
          timer.style.display = 'none';
          const retry = el('button', { class: 'btn btn-ghost', type: 'button' }, icon('retry', 'sm'), t('messages.retry'));
          const send = el('button', { class: 'btn btn-primary', type: 'button' }, icon('send', 'sm'), t('messages.sendRecording'));
          if (!previewActions) {
            previewActions = el('div', { class: 'modal-actions' });
            box.appendChild(previewActions);
          }
          clear(previewActions);
          previewActions.append(retry, send);
          retry.addEventListener('click', async () => {
            if (resultUrl) URL.revokeObjectURL(resultUrl);
            resultUrl = null;
            result = null;
            video.removeAttribute('src');
            video.controls = false;
            video.muted = true;
            video.load();
            clear(previewActions);
            switchBtn.style.display = '';
            recordBtn.style.display = '';
            timer.style.display = '';
            await begin();
          });
          send.addEventListener('click', () => {
            if (result) openRecordedPreview(result, 'videoNote');
            close();
          });
        };

        recordBtn.addEventListener('click', async () => {
          if (!ready) return;
          if (!recording) {
            recorder.startRecording();
            recording = true;
            tick = 0;
            timer.style.display = '';
            timer.textContent = '0:00';
            timerId = setInterval(() => {
              tick = recorder.elapsed();
              timer.textContent = formatDuration(tick);
              if (tick >= 60) stop();
            }, 200);
            paintControls();
          } else {
            await stop();
          }
        });
        switchBtn.addEventListener('click', async () => {
          if (!ready) return;
          switchBtn.disabled = true;
          status.textContent = t('messages.switchCamera');
          try {
            await recorder.flip(video);
            status.textContent = readyStatus();
          } catch (error) {
            if (error.code !== 'cancelled') status.textContent = t('messages.cameraUnsupported');
          }
          paintControls();
        });
        cancel.addEventListener('click', () => { recorder.cancel(); close(); });

        box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('messages.videoNote') })));
        box.appendChild(el('div', { class: 'recorder-stage' }, video, el('div', { class: 'recorder-timer' }, timer)));
        box.append(status, el('div', { class: 'modal-actions' }, cancel, switchBtn, recordBtn));
        begin();
      }, { onClose: () => {
        recorder.cancel();
        URL.revokeObjectURL(resultUrl || '');
      } });
    }

    /* ---- attach menu -------------------------------------------------- */

    function openPollComposer() {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' },
          el('h2', {}, icon('poll', 'sm'), ' ', t('poll.createTitle'))));
        const composer = buildPollComposer({
          submitLabel: t('poll.send'),
          onSubmit: async (poll) => {
            const { message } = await api.sendMessage(targetId, { poll });
            append(message);
            refreshConversations();
            close();
            toast(t('poll.sent'), 'success');
          },
        });
        box.appendChild(composer.node);
        setTimeout(() => composer.focus(), 0);
      });
    }

    function openAttachMenu() {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('messages.attach') })));
        const sheet = el('div', { class: 'sheet' });
        const item = (label, iconName, onClick) => el('button', {
          class: 'sheet-item', type: 'button', onClick: () => { close(); onClick(); },
        }, icon(iconName, 'sm'), el('span', { text: label }));
        sheet.append(
          item(t('messages.photo'), 'image', () => pickFile('image')),
          item(t('messages.video'), 'video', () => pickFile('video')),
          item(t('messages.audio'), 'music', () => pickFile('audio')),
          item(t('messages.document'), 'file', () => pickFile('file')),
          item(t('messages.videoNote'), 'camera', () => openVideoMessage()),
          item(t('poll.createTitle'), 'poll', () => openPollComposer()),
        );
        box.appendChild(sheet);
      });
    }

    /* ---- composer ----------------------------------------------------- */

    const attachBtn = el('button', {
      class: 'icon-btn plain composer-tool', type: 'button',
      'aria-label': t('messages.attach'), title: t('messages.attach'),
      onClick: openAttachMenu,
    }, icon('paperclip', 'sm'));

    const micBtn = el('button', {
      class: 'icon-btn plain composer-tool composer-mic', type: 'button',
      'aria-label': t('messages.recordVoice'), title: t('messages.recordVoice'),
    }, icon('mic', 'sm'));

    const videoBtn = el('button', {
      class: 'icon-btn plain composer-tool composer-camera', type: 'button',
      'aria-label': t('messages.videoNote'), title: t('messages.videoHint'),
      onClick: openVideoMessage,
    }, icon('camera', 'sm'));

    micBtn.addEventListener('click', () => {
      // Tap once to start; the recording then runs hands-free until Stop.
      if (voiceStarting) return;
      if (voice) stopVoice();
      else startVoice();
    });
    micBtn.addEventListener('contextmenu', (event) => event.preventDefault());

    const form = el('form', { class: 'chat-form' },
      attachBtn,
      micBtn,
      videoBtn,
      previewBtn,
      input,
      el('button', { class: 'btn btn-primary send-btn', type: 'submit', 'aria-label': t('messages.send') }, icon('send', 'sm')),
    );
    const composer = el('div', { class: 'composer-wrap' }, mentionMenu, form);
    input.addEventListener('input', () => { onInputChange(); saveDraft(); detectMention(); grow(); });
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
        const { message } = await api.sendMessage(targetId, {
          body,
          replyTo: replyTarget ? replyTarget.id : undefined,
          previewDisabled: previewDisabledNext,
        });
        repliedTo = null;
        clearDraft();
        paintReplyBar();
        append(message);
        refreshConversations();
        if (previewDisabledNext) {
          previewDisabledNext = false;
          previewBtn.classList.remove('active');
          previewBtn.replaceChildren(icon('eye', 'sm'));
          previewBtn.setAttribute('aria-pressed', 'false');
        }
      } catch (error) {
        toast(error.message, 'error');
        input.value = body;
        saveDraft();
        grow();
      } finally {
        sending = false;
        input.disabled = false;
        input.focus();
      }
    });

    const readOnlyNote = el('p', { class: 'chat-readonly muted' },
      icon('lock', 'sm'), ' ', t('messages.archivedReadOnly'));
    const footer = el('div', { class: 'chat-footer' }, recordBar, replyBar, selectBar, archived ? readOnlyNote : composer);
    const chatBox = el('div', { class: 'chat frame' });
    chatBox.append(head, pinnedBox, bubbles, footer);
    chatPanel.appendChild(chatBox);
    paintPinned();
    paintReplyBar();
    for (const message of data.messages) append(message, false);
    paintStatus();
    requestAnimationFrame(() => { bubbles.scrollTop = bubbles.scrollHeight; });
    if (!archived) input.focus();
    onRouteCleanup(() => {
      closeMention();
      clearTimeout(typingExpire);
      cancelVoice();
      chatBox.querySelectorAll('audio, video').forEach((media) => media.pause());
    });

    /* ---- live updates ------------------------------------------------- */

    if (archived) {
      // A saved thread is frozen: no polling, typing, receipts or reactions.
      return;
    }

    let polling = false;
    bindRoute('tick', async () => {
      if (!document.body.contains(chatPanel)) return;
      if (polling) return;
      polling = true;
      try {
        const result = await api.messages(targetId, { since: lastId });
        if (!mount.isConnected) return;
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
      } finally {
        polling = false;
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
    const onPageHide = () => {
      stopTypingSignal();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    onRouteCleanup(() => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      stopTypingSignal();
    });
  }

  /* ---- private Saved Messages -------------------------------------- */

  async function paintSaved() {
    clear(chatPanel);
    const frame = el('div', { class: 'chat frame' });
    const head = el('div', { class: 'chat-head' },
      el('button', { class: 'icon-btn plain chat-back', type: 'button', 'aria-label': t('messages.back'), onClick: () => navigate('/messages') }, icon('back')),
      el('span', { class: 'avatar is-fallback', style: { '--av-size': '40px' } }, icon('bookmark', 'sm')),
      el('span', { class: 'who' },
        el('span', { class: 'name name-row' }, el('span', { text: t('messages.savedMessages') })),
        el('span', { class: 'handle', text: t('messages.savedHint') }),
      ),
    );
    const body = el('div', { class: 'bubbles' });
    frame.append(head, body);
    chatPanel.appendChild(frame);
    body.appendChild(spinner());

    let items = [];
    try {
      items = (await api.savedMessages()).items || [];
    } catch (error) {
      body.replaceChildren(el('p', { class: 'muted', text: error.message }));
      return;
    }

    const savedAttachment = (attachment) => {
      if (!attachment) return null;
      switch (attachment.kind) {
        case 'image': return imageThumb(attachment);
        case 'video':
        case 'videoNote': return videoPlayer(attachment, { note: attachment.kind === 'videoNote' });
        case 'audio':
        case 'voice': return audioPlayer(attachment);
        default: return fileCard(attachment);
      }
    };

    const paint = () => {
      clear(body);
      if (!items.length) {
        body.appendChild(el('p', { class: 'muted', style: { padding: '1rem' }, text: t('messages.savedEmpty') }));
        return;
      }
      for (const item of items) {
        const card = el('div', { class: 'saved-card' });
        const meta = el('div', { class: 'saved-meta' });
        if (item.source && item.source.senderName) {
          meta.appendChild(el('span', { text: t('messages.savedFrom', { name: item.source.senderName }) }));
        }
        meta.appendChild(el('span', { text: timeAgo(item.originalCreatedAt || item.savedAt) }));
        if (item.source && item.source.conversationId) {
          meta.appendChild(el('button', {
            class: 'btn sm btn-ghost', type: 'button',
            onClick: () => navigate(`/messages/${item.source.conversationId}`),
          }, icon('chat', 'sm'), t('messages.openSource')));
        }
        card.appendChild(meta);
        if (item.forwardedFrom) {
          card.appendChild(el('span', { class: 'msg-forwarded' }, icon('share', 'sm'),
            el('span', { text: t('messages.forwardedFrom', { name: item.forwardedFrom }) })));
        }
        if (item.body) card.appendChild(el('span', { class: 'msg-text', dir: 'auto' }, renderRichText(item.body, { previews: state.user?.linkPreviews !== false })));
        const media = savedAttachment(item.attachment);
        if (media) card.appendChild(media);
        card.appendChild(el('div', { class: 'saved-actions' },
          el('button', {
            class: 'btn sm btn-ghost', type: 'button',
            onClick: async () => {
              const ok = await confirmDialog({
                title: t('messages.removeSavedTitle'),
                message: t('messages.removeSavedMessage'),
                confirmLabel: t('messages.removeSaved'),
                cancelLabel: t('action.cancel'),
                danger: true,
              });
              if (!ok) return;
              try {
                await api.deleteSaved(item.id);
                items = items.filter((entry) => entry.id !== item.id);
                paint();
                toast(t('messages.removedSaved'), 'success');
              } catch (error) {
                toast(error.message, 'error');
              }
            },
          }, icon('trash', 'sm'), t('messages.removeSaved')),
        ));
        body.appendChild(card);
      }
    };
    paint();
  }
}
