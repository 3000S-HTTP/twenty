/**
 * Privacy Checkup — a read-only overview of the privacy settings TWENTY
 * actually has. It never changes a setting: every row links to the existing
 * control in Settings, and all values come from the authorized account API.
 */
import { el, icon, spinner, toast } from '../ui.js';
import { api } from '../api.js';
import { state, navigate } from '../store.js';
import { t, formatNumber } from '../i18n.js';

const REVIEW_KEY = 'twenty_privacy_reviewed';

function readReviewed() {
  try {
    const parsed = JSON.parse(localStorage.getItem(REVIEW_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}
function writeReviewed(set) {
  try { localStorage.setItem(REVIEW_KEY, JSON.stringify([...set])); } catch { /* ignore */ }
}

export async function renderPrivacy(mount) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('div', { class: 'row between wrap', style: { marginBottom: '.8rem' } },
    el('h1', { class: 'page-title' }, icon('lock'), t('privacy.title')),
    el('button', { class: 'btn', type: 'button', onClick: () => navigate('/settings') },
      icon('gear', 'sm'), t('privacy.openSettings')),
  ));
  wrap.appendChild(el('p', { class: 'hint privacy-lead', text: t('privacy.lead') }));
  mount.appendChild(wrap);

  const body = el('div');
  wrap.appendChild(body);
  body.appendChild(spinner());

  let profile = null;
  let mutes = [];
  try {
    const [profileData, muteData] = await Promise.all([
      api.profile(state.user.username),
      api.mutes().catch(() => ({ users: [] })),
    ]);
    profile = profileData;
    mutes = muteData.users || [];
  } catch (error) {
    body.replaceChildren(el('p', { class: 'muted', text: error.message }));
    return;
  }

  const user = state.user;
  const statusVisibility = profile?.status?.visibility || null;
  const onOff = (value) => (value ? 'privacy.valOn' : 'privacy.valOff');

  const categories = [
    {
      id: 'profile', icon: 'user', titleKey: 'privacy.catProfile',
      valueKey: 'privacy.valProfilePublic', tone: 'public', hintKey: 'privacy.hintProfile',
    },
    {
      id: 'status', icon: 'sparkle', titleKey: 'privacy.catStatus',
      valueKey: !statusVisibility ? 'privacy.valStatusNone'
        : statusVisibility === 'friends' ? 'privacy.valStatusFriends'
          : statusVisibility === 'only_me' ? 'privacy.valStatusPrivate' : 'privacy.valStatusEveryone',
      tone: !statusVisibility ? 'na' : statusVisibility === 'friends' ? 'friends'
        : statusVisibility === 'only_me' ? 'private' : 'public',
      hintKey: 'privacy.hintStatus',
    },
    {
      id: 'posts', icon: 'image', titleKey: 'privacy.catPosts',
      valueKey: 'privacy.valPostsPublic', tone: 'public', hintKey: 'privacy.hintPosts',
    },
    {
      id: 'comments', icon: 'chat', titleKey: 'privacy.catComments',
      valueKey: 'privacy.valCommentsPerPost', tone: 'public', hintKey: 'privacy.hintComments',
    },
    {
      id: 'receipts', icon: 'eye', titleKey: 'privacy.catReceipts',
      valueKey: onOff(user.readReceipts !== false), tone: user.readReceipts !== false ? 'on' : 'off',
      hintKey: 'privacy.hintReceipts',
    },
    {
      id: 'typing', icon: 'pencil', titleKey: 'privacy.catTyping',
      valueKey: onOff(user.typingIndicators !== false), tone: user.typingIndicators !== false ? 'on' : 'off',
      hintKey: 'privacy.hintTyping',
    },
    {
      id: 'mentions', icon: 'atSign', titleKey: 'privacy.catMentions',
      valueKey: onOff(user.mentionNotifications !== false), tone: user.mentionNotifications !== false ? 'on' : 'off',
      hintKey: 'privacy.hintMentions',
    },
    {
      id: 'previews', icon: 'link', titleKey: 'privacy.catPreviews',
      valueKey: onOff(user.linkPreviews !== false), tone: user.linkPreviews !== false ? 'on' : 'off',
      hintKey: 'privacy.hintPreviews',
    },
    {
      id: 'mutes', icon: 'volumeOff', titleKey: 'privacy.catMutes',
      valueKey: 'privacy.valMutesCount', count: mutes.length, tone: mutes.length ? 'on' : 'na',
      hintKey: 'privacy.hintMutes',
    },
    {
      id: 'blocks', icon: 'lock', titleKey: 'privacy.catBlocks',
      valueKey: 'privacy.valUnavailable', tone: 'na', hintKey: 'privacy.hintBlocks',
    },
  ];

  // Real, derived suggestions — descriptive, never alarmist.
  const tips = [];
  tips.push({ icon: 'user', key: 'privacy.tipProfile' });
  if (statusVisibility === 'everyone') tips.push({ icon: 'sparkle', key: 'privacy.tipStatusEveryone' });
  if (user.readReceipts !== false) tips.push({ icon: 'eye', key: 'privacy.tipReceipts' });
  if (user.typingIndicators !== false) tips.push({ icon: 'pencil', key: 'privacy.tipTyping' });
  if (user.linkPreviews !== false) tips.push({ icon: 'link', key: 'privacy.tipPreviews' });
  if (mutes.length) tips.push({ icon: 'volumeOff', key: 'privacy.tipMutes', count: mutes.length });

  const reviewed = readReviewed();
  const summary = el('p', { class: 'hint privacy-progress' });
  const paintSummary = () => {
    const done = categories.filter((c) => reviewed.has(c.id)).length;
    summary.textContent = t('privacy.reviewedCount', { done: formatNumber(done), total: formatNumber(categories.length) });
  };
  paintSummary();

  const list = el('div', { class: 'privacy-list' });
  for (const category of categories) {
    const checkbox = el('input', { type: 'checkbox', class: 'switch-input' });
    checkbox.checked = reviewed.has(category.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) reviewed.add(category.id); else reviewed.delete(category.id);
      writeReviewed(reviewed);
      paintSummary();
    });
    list.appendChild(el('div', { class: 'privacy-row frame' },
      el('span', { class: 'privacy-icon' }, icon(category.icon, 'sm')),
      el('div', { class: 'privacy-main' },
        el('div', { class: 'privacy-title-row' },
          el('b', { class: 'privacy-title', text: t(category.titleKey) }),
          el('span', { class: `priv-tone ${category.tone}`, text: t(category.valueKey, { count: formatNumber(category.count || 0) }) }),
        ),
        el('p', { class: 'privacy-hint', text: t(category.hintKey) }),
      ),
      el('div', { class: 'privacy-actions' },
        el('button', { class: 'btn sm', type: 'button', onClick: () => navigate('/settings') },
          icon('gear', 'sm'), t('privacy.review')),
        el('label', { class: 'privacy-reviewed', title: t('privacy.markReviewed') },
          checkbox, el('span', { text: t('privacy.markReviewed') })),
      ),
    ));
  }

  const tipsBox = el('section', { class: 'frame privacy-tips' },
    el('h2', { class: 'grid-title' }, icon('sparkle'), t('privacy.tipsTitle')),
    el('ul', { class: 'privacy-tip-list' },
      ...tips.map((tip) => el('li', {},
        icon(tip.icon, 'sm'),
        el('span', { text: t(tip.key, { count: formatNumber(tip.count || 0) }) }),
      )),
    ),
    el('div', { class: 'mt' },
      el('button', { class: 'btn sm', type: 'button', onClick: () => navigate('/settings') },
        icon('gear', 'sm'), t('privacy.openSettings')),
    ),
  );

  body.replaceChildren(
    el('div', { class: 'privacy-head' }, el('h2', { class: 'grid-title' }, icon('check', 'sm'), t('privacy.overview')), summary),
    list,
    tipsBox,
  );
}