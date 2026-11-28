import { el, icon, clear, spinner, avatar, timeAgo, toast, emptyState, creatorBadge } from '../ui.js';
import { api } from '../api.js';
import { state, navigate } from '../store.js';
import { postCard } from '../postcard.js';
import { t } from '../i18n.js';

export async function renderPost(mount, { id }) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('button', {
    class: 'btn btn-ghost sm', type: 'button', style: { marginBottom: '1rem' },
    onClick: () => (history.length > 1 ? history.back() : navigate('/')),
  }, icon('back', 'sm'), t('post.back')));
  mount.appendChild(wrap);

  const content = el('div');
  wrap.appendChild(content);
  content.appendChild(spinner());

  let post;
  try {
    ({ post } = await api.post(id));
  } catch (error) {
    clear(content);
    content.appendChild(emptyState('close', t('post.notAvailable'), error.message));
    return;
  }

  const card = postCard(post, { onDeleted: () => navigate('/') });
  content.replaceChildren(card);

  const commentsBox = el('section', { class: 'frame', style: { padding: '1rem', marginTop: '1rem' } });
  commentsBox.appendChild(el('h2', { class: 'grid-title' }, icon('chat'), t('post.comments')));
  const commentsList = el('div', { class: 'comments' });
  commentsBox.appendChild(commentsList);
  content.appendChild(commentsBox);

  const commentInput = el('textarea', { placeholder: t('post.addComment'), maxlength: '500', 'aria-label': t('post.addCommentAria') });
  const sendBtn = el('button', { class: 'btn btn-primary', type: 'button' }, icon('send', 'sm'), t('action.post'));
  const form = el('div', { class: 'comment-form mt' },
    avatar(state.user, 36),
    el('div', { style: { flex: '1' } }, commentInput),
    sendBtn,
  );

  function commentNode(comment) {
    const canDelete = state.user && (state.user.id === comment.author.id || state.user.id === post.author.id);
    const node = el('div', { class: 'comment' },
      avatar(comment.author, 36),
      el('div', { class: 'bubble' },
        el('div', { class: 'comment-body', text: comment.body }),
        el('div', { class: 'comment-meta' },
          el('span', { class: 'name-row' },
            el('a', { class: 'name', href: `#/u/${encodeURIComponent(comment.author.username)}`, text: comment.author.displayName || comment.author.username }),
            creatorBadge(comment.author),
          ),
          el('span', { text: timeAgo(comment.createdAt) }),
          canDelete ? el('button', {
            class: 'rm', type: 'button',
            onClick: async () => {
              try {
                await api.deleteComment(comment.id);
                node.remove();
                post.commentCount = Math.max(0, post.commentCount - 1);
                toast(t('post.commentRemoved'), 'success');
              } catch (error) {
                toast(error.message, 'error');
              }
            },
          }, t('action.delete')) : null,
        ),
      ),
    );
    return node;
  }

  try {
    const { comments } = await api.comments(post.id);
    clear(commentsList);
    if (!comments.length) commentsList.appendChild(el('p', { class: 'muted', text: t('post.noComments') }));
    else for (const comment of comments) commentsList.appendChild(commentNode(comment));
  } catch (error) {
    clear(commentsList);
    commentsList.appendChild(el('p', { class: 'muted', text: error.message }));
  }

  let sending = false;
  async function submit() {
    const body = commentInput.value.trim();
    if (!body || sending) return;
    sending = true;
    sendBtn.disabled = true;
    try {
      const { comment } = await api.addComment(post.id, body);
      const empty = commentsList.querySelector('.muted');
      if (empty) empty.remove();
      commentsList.appendChild(commentNode(comment));
      commentInput.value = '';
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      sending = false;
      sendBtn.disabled = false;
    }
  }

  sendBtn.addEventListener('click', submit);
  commentInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  });
  commentsBox.appendChild(form);
}