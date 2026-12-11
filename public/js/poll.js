/**
 * The shared poll engine on the client: one composer and one results/voting
 * widget used by both Direct chat messages and standalone feed posts. All
 * numbers come from the server (GET /api/polls/:id); nothing here is allowed
 * to be the source of truth for counts.
 */
import { el, icon, toast, spinner, clear } from './ui.js';
import { api } from './api.js';
import { t, formatNumber } from './i18n.js';

export const MAX_POLL_OPTIONS = 10;
export const MIN_POLL_OPTIONS = 2;
const MAX_QUESTION = 500;
const MAX_OPTION = 200;
const MAX_DESCRIPTION = 1000;

const optionWord = (index) => t('poll.optionN', { number: formatNumber(index + 1) });

/** Normalize a poll text field to a plain string. The server always sends
 *  strings, but an option/question that ever arrives as an object (for example
 *  a legacy `{ text }` shape) must render as readable text — never as
 *  "[object Object]". Unknown shapes collapse to an empty string. */
function pollText(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    if (typeof value.text === 'string') return value.text;
    if (typeof value.label === 'string') return value.label;
  }
  return '';
}

/** The options array, tolerating a missing or malformed list. Invalid entries
 *  (null, scalars) are dropped and a bare string is treated as option text, so a
 *  broken payload renders readable content instead of throwing or leaking an
 *  object. */
function pollOptions(poll) {
  if (!poll || !Array.isArray(poll.options)) return [];
  const out = [];
  poll.options.forEach((option, index) => {
    if (typeof option === 'string') {
      out.push({ id: index + 1, text: option, votes: 0, percent: 0, mine: false });
    } else if (option && typeof option === 'object') {
      out.push(option);
    }
  });
  return out;
}

/** Build the poll editor used by the post composer and the chat attach sheet.
 *  Resolves through `onSubmit(poll)`; the returned node owns its own error and
 *  busy state. `submitLabel` is the action button text. */
export function buildPollComposer({ onSubmit, submitLabel, hint } = {}) {
  const state = {
    question: '',
    description: '',
    options: ['', ''],
    anonymous: true,
    multiple: false,
    publicVotes: false,
  };

  const node = el('div', { class: 'poll-composer' });
  const errorBox = el('div');
  const previewBox = el('div', { class: 'poll-composer-preview' });

  const question = el('input', {
    type: 'text', class: 'poll-question', dir: 'auto', maxlength: String(MAX_QUESTION),
    placeholder: t('poll.questionPlaceholder'),
  });
  const description = el('textarea', {
    class: 'poll-description content-input', dir: 'auto', maxlength: String(MAX_DESCRIPTION), rows: '2',
    placeholder: t('poll.descriptionPlaceholder'),
  });
  question.value = state.question;
  description.value = state.description;

  const optionsList = el('div', { class: 'poll-options-editor' });

  const anonymousToggle = el('input', { type: 'checkbox', id: 'poll-anonymous' });
  const multipleToggle = el('input', { type: 'checkbox', id: 'poll-multiple' });
  const publicToggle = el('input', { type: 'checkbox', id: 'poll-public' });
  anonymousToggle.checked = true;

  function paintPreview() {
    clear(previewBox);
    previewBox.appendChild(el('div', { class: 'poll-composer-preview-head' },
      icon('poll', 'sm'), t('poll.preview')));
    previewBox.appendChild(renderPollSurface({
      question: state.question || t('poll.questionPlaceholder'),
      description: state.description,
      anonymous: state.anonymous,
      multiple: state.multiple,
      publicVotes: state.publicVotes,
      closed: false,
      totalVotes: 0,
      myVotes: [],
      voted: false,
      canVote: false,
      options: state.options.map((text, index) => ({
        id: index + 1,
        text: text || optionWord(index),
        votes: 0,
        percent: 0,
        mine: false,
      })),
    }, { preview: true }));
  }

  function syncOptions() {
    clear(optionsList);
    state.options.forEach((value, index) => {
      const row = el('div', { class: 'poll-option-row' });
      const input = el('input', {
        type: 'text', class: 'poll-option-input', dir: 'auto', maxlength: String(MAX_OPTION),
        placeholder: optionWord(index), value,
        'aria-label': optionWord(index),
      });
      input.addEventListener('input', () => {
        state.options[index] = input.value;
        paintPreview();
        syncSubmit();
      });
      row.appendChild(input);
      if (state.options.length > MIN_POLL_OPTIONS) {
        row.appendChild(el('button', {
          class: 'icon-btn plain poll-option-remove', type: 'button',
          'aria-label': t('poll.removeOption'), title: t('poll.removeOption'),
          onClick: () => {
            state.options.splice(index, 1);
            syncOptions();
            paintPreview();
            syncSubmit();
          },
        }, icon('close', 'sm')));
      }
      optionsList.appendChild(row);
    });
    if (state.options.length < MAX_POLL_OPTIONS) {
      optionsList.appendChild(el('button', {
        class: 'btn sm poll-add-option', type: 'button',
        onClick: () => {
          state.options.push('');
          syncOptions();
          paintPreview();
          syncSubmit();
          const inputs = optionsList.querySelectorAll('.poll-option-input');
          inputs[inputs.length - 1]?.focus();
        },
      }, icon('plus', 'sm'), t('poll.addOption')));
    }
  }

  const submit = el('button', { class: 'btn btn-primary', type: 'button', disabled: true }, submitLabel || t('poll.send'));
  let busy = false;

  function normalize() {
    const opts = state.options.map((value) => value.replace(/\s+/g, ' ').trim()).filter(Boolean);
    return {
      question: state.question.replace(/\s+/g, ' ').trim(),
      description: state.description.trim(),
      options: opts,
      anonymous: !!state.anonymous,
      multiple: !!state.multiple,
      publicVotes: !!state.publicVotes && !state.anonymous,
    };
  }

  function valid() {
    const poll = normalize();
    if (!poll.question) return false;
    if (poll.options.length < MIN_POLL_OPTIONS) return false;
    const seen = new Set();
    for (const option of poll.options) {
      const key = option.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
    }
    return true;
  }

  function syncSubmit() {
    submit.disabled = busy || !valid();
  }

  function paintToggles() {
    anonymousToggle.checked = state.anonymous;
    multipleToggle.checked = state.multiple;
    publicToggle.checked = state.publicVotes;
    publicToggle.disabled = state.anonymous;
  }

  question.addEventListener('input', () => {
    state.question = question.value;
    paintPreview();
    syncSubmit();
  });
  description.addEventListener('input', () => {
    state.description = description.value;
    paintPreview();
    syncSubmit();
  });
  anonymousToggle.addEventListener('change', () => {
    state.anonymous = anonymousToggle.checked;
    if (state.anonymous) state.publicVotes = false;
    paintToggles();
    paintPreview();
  });
  multipleToggle.addEventListener('change', () => {
    state.multiple = multipleToggle.checked;
    paintPreview();
  });
  publicToggle.addEventListener('change', () => {
    state.publicVotes = publicToggle.checked;
    paintPreview();
  });

  submit.addEventListener('click', async () => {
    if (busy) return;
    const poll = normalize();
    if (!poll.question) {
      errorBox.replaceChildren(el('div', { class: 'form-error', text: t('poll.errorQuestion') }));
      return;
    }
    if (poll.options.length < MIN_POLL_OPTIONS) {
      errorBox.replaceChildren(el('div', { class: 'form-error', text: t('poll.errorOptions') }));
      return;
    }
    const seen = new Set();
    for (const option of poll.options) {
      const key = option.toLowerCase();
      if (seen.has(key)) {
        errorBox.replaceChildren(el('div', { class: 'form-error', text: t('poll.errorDuplicate') }));
        return;
      }
      seen.add(key);
    }
    errorBox.replaceChildren();
    busy = true;
    submit.disabled = true;
    const label = submit.textContent;
    clear(submit);
    submit.append(el('span', { class: 'spinner sm' }), t('poll.publishing'));
    try {
      await onSubmit(poll);
    } catch (error) {
      errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
      busy = false;
      clear(submit);
      submit.textContent = label;
      syncSubmit();
    }
  });

  node.append(
    el('div', { class: 'field' },
      el('label', { text: t('poll.question') }),
      question,
    ),
    el('div', { class: 'field' },
      el('label', { text: t('poll.description') }),
      description,
    ),
    el('div', { class: 'field' },
      el('label', { text: t('poll.options') }),
      optionsList,
    ),
    el('div', { class: 'poll-settings' },
      el('label', { class: 'hint poll-setting', for: 'poll-anonymous' },
        anonymousToggle, el('span', { text: t('poll.anonymous') })),
      el('label', { class: 'hint poll-setting', for: 'poll-multiple' },
        multipleToggle, el('span', { text: t('poll.multiple') })),
      el('label', { class: 'hint poll-setting', for: 'poll-public' },
        publicToggle, el('span', { text: t('poll.publicVotes') })),
    ),
    el('p', { class: 'hint', text: t('poll.multipleHint') }),
    el('p', { class: 'hint', text: t('poll.publicVotesHint') }),
    errorBox,
  );
  if (hint) node.appendChild(el('p', { class: 'hint', text: hint }));
  node.append(previewBox, el('div', { class: 'row wrap mt' }, submit));

  syncOptions();
  paintToggles();
  paintPreview();
  syncSubmit();
  return { node, focus: () => question.focus() };
}

/** A synchronous, read-only render of a poll used for the live preview. */
function renderPollSurface(poll, { preview = false } = {}) {
  const box = el('div', { class: `poll-surface${preview ? ' is-preview' : ''}` });
  const question = pollText(poll.question);
  const description = pollText(poll.description);
  if (question) box.appendChild(el('p', { class: 'poll-question-text', dir: 'auto', text: question }));
  if (description) box.appendChild(el('p', { class: 'poll-description-text', dir: 'auto', text: description }));
  const list = el('div', { class: 'poll-option-list' });
  for (const option of pollOptions(poll)) {
    list.appendChild(el('div', { class: 'poll-option-static' },
      el('span', { class: 'poll-option-bar', style: { width: `${Number(option.percent) || 0}%` } }),
      el('span', { class: 'poll-option-label', dir: 'auto' },
        option.mine ? icon('check', 'sm') : null,
        el('span', { text: pollText(option.text) }),
      ),
      el('span', { class: 'poll-option-percent', text: `${formatNumber(Number(option.percent) || 0)}%` }),
    ));
  }
  box.appendChild(list);
  box.appendChild(el('div', { class: 'poll-foot' },
    el('span', { class: 'poll-total', text: t('poll.totalVotes', { count: formatNumber(Number(poll.totalVotes) || 0) }) }),
    el('span', { class: 'poll-flags' },
      poll.closed ? el('span', { class: 'poll-flag closed' }, icon('lock', 'sm'), t('poll.closed')) : null,
      poll.anonymous ? el('span', { class: 'poll-flag' }, icon('eyeOff', 'sm'), t('poll.anonymousBadge')) : null,
      poll.multiple ? el('span', { class: 'poll-flag' }, icon('select', 'sm'), t('poll.multipleBadge')) : null,
      poll.publicVotes ? el('span', { class: 'poll-flag' }, icon('eye', 'sm'), t('poll.publicBadge')) : null,
    ),
  ));
  return box;
}

/**
 * The interactive poll widget. It loads its own data from the server, lets the
 * viewer select options and cast/change a vote, and always repaints from the
 * server's authoritative response. `pollId` identifies the shared poll; a chat
 * poll and its forwards all point at the same id.
 */
export function pollWidget(pollId, { onChange } = {}) {
  const node = el('div', { class: 'poll' });
  let poll = null;
  let pending = null; // Set of option ids chosen locally, not yet submitted.
  let busy = false;

  /** The viewer's committed option ids, tolerating a malformed payload. */
  function myVoteIds() {
    return new Set(Array.isArray(poll?.myVotes) ? poll.myVotes.map((value) => Number(value)) : []);
  }

  function currentSelection() {
    if (pending) return new Set(pending);
    return myVoteIds();
  }

  function selectionChanged() {
    if (!pending) return false;
    const mine = myVoteIds();
    if (mine.size !== pending.size) return true;
    for (const id of pending) if (!mine.has(id)) return true;
    return false;
  }

  function toggleOption(optionId) {
    if (!poll || !poll.canVote || poll.closed) return;
    if (!pending) pending = currentSelection();
    if (poll.multiple) {
      if (pending.has(optionId)) pending.delete(optionId);
      else pending.add(optionId);
    } else {
      if (pending.has(optionId)) pending.delete(optionId);
      else pending = new Set([optionId]);
    }
    paint();
  }

  async function submitVote() {
    if (!poll || busy) return;
    const optionIds = [...currentSelection()];
    busy = true;
    paint();
    try {
      const { poll: fresh } = await api.votePoll(poll.id, optionIds);
      if (fresh) poll = fresh;
      pending = null;
      onChange?.(poll);
    } catch (error) {
      toast(error.message || t('poll.voteFailed'), 'error');
    } finally {
      busy = false;
      paint();
    }
  }

  function paint() {
    clear(node);
    if (!poll) {
      node.appendChild(spinner());
      return;
    }
    const selection = currentSelection();
    const interactive = poll.canVote && !poll.closed;
    const surface = el('div', { class: 'poll-surface' });
    const question = pollText(poll.question);
    const description = pollText(poll.description);
    if (question) surface.appendChild(el('p', { class: 'poll-question-text', dir: 'auto', text: question }));
    if (description) surface.appendChild(el('p', { class: 'poll-description-text', dir: 'auto', text: description }));

    const list = el('div', { class: 'poll-option-list' });
    for (const option of pollOptions(poll)) {
      const chosen = selection.has(Number(option.id));
      const committed = myVoteIds().has(Number(option.id));
      const row = el(interactive ? 'button' : 'div', {
        class: `poll-option${chosen ? ' chosen' : ''}${committed ? ' committed' : ''}${interactive ? ' interactive' : ''}`,
        type: interactive ? 'button' : undefined,
        'aria-pressed': interactive ? String(chosen) : undefined,
        ...(interactive ? { onClick: () => toggleOption(Number(option.id)) } : {}),
      },
        el('span', { class: 'poll-option-bar', style: { width: `${Number(option.percent) || 0}%` } }),
        el('span', { class: 'poll-option-label', dir: 'auto' },
          committed ? el('span', { class: 'poll-option-check' }, icon('check', 'sm')) : null,
          el('span', { class: 'poll-option-text', text: pollText(option.text) }),
        ),
        el('span', { class: 'poll-option-meta' },
          el('span', { class: 'poll-option-percent', text: `${formatNumber(Number(option.percent) || 0)}%` }),
          el('span', { class: 'poll-option-count', text: t('poll.votesCount', { count: formatNumber(Number(option.votes) || 0) }) }),
        ),
      );
      if (Array.isArray(option.voters) && option.voters.length) {
        row.appendChild(el('span', { class: 'poll-option-voters' },
          option.voters.slice(0, 6).map((voter) => el('span', { class: 'poll-voter', text: pollText(voter && voter.displayName) || pollText(voter && voter.username) || '' })),
        ));
      }
      list.appendChild(row);
    }
    surface.appendChild(list);
    if (!list.childNodes.length) {
      surface.appendChild(el('p', { class: 'hint', text: t('poll.unavailable') }));
    }

    surface.appendChild(el('div', { class: 'poll-foot' },
      el('span', { class: 'poll-total', text: t('poll.totalVotes', { count: formatNumber(Number(poll.totalVotes) || 0) }) }),
      el('span', { class: 'poll-flags' },
        poll.closed ? el('span', { class: 'poll-flag closed' }, icon('lock', 'sm'), t('poll.closed')) : null,
        poll.anonymous ? el('span', { class: 'poll-flag' }, icon('eyeOff', 'sm'), t('poll.anonymousBadge')) : null,
        poll.multiple ? el('span', { class: 'poll-flag' }, icon('select', 'sm'), t('poll.multipleBadge')) : null,
        poll.publicVotes ? el('span', { class: 'poll-flag' }, icon('eye', 'sm'), t('poll.publicBadge')) : null,
      ),
    ));

    if (interactive && selectionChanged()) {
      const action = el('button', { class: 'btn sm btn-primary poll-vote-btn', type: 'button', disabled: busy },
        busy ? t('poll.saving') : (poll.voted ? t('poll.changeVote') : t('poll.vote')));
      action.addEventListener('click', (event) => { event.stopPropagation(); submitVote(); });
      surface.appendChild(el('div', { class: 'poll-action' }, action));
    } else if (poll.closed) {
      surface.appendChild(el('p', { class: 'hint', text: t('poll.closedHint') }));
    }
    node.appendChild(surface);
  }

  async function load() {
    clear(node);
    node.appendChild(spinner());
    try {
      const { poll: data } = await api.poll(pollId);
      if (data) poll = data;
    } catch (error) {
      node.replaceChildren(el('p', { class: 'muted', text: error.message || t('poll.unavailable') }));
      return;
    }
    paint();
  }

  load();
  return { node, reload: load, get poll() { return poll; } };
}
