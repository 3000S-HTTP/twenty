/**
 * Reaction style preference.
 *
 * The chosen icon is the one shown on every like control (feed cards, post
 * pages and profile grids). It only decides how a like *looks* — liking still
 * uses the exact same like/unlike records and endpoint, so nothing about the
 * stored data changes.
 *
 * The preference lives in localStorage alongside the theme and language.
 */

const STORAGE_KEY = 'twenty_reaction';

export const REACTIONS = [
  { id: 'heart', icon: 'heart', labelKey: 'reaction.heart' },
  { id: 'star', icon: 'star', labelKey: 'reaction.star' },
  { id: 'sparkle', icon: 'sparkle', labelKey: 'reaction.sparkle' },
  { id: 'thumbsUp', icon: 'thumbsUp', labelKey: 'reaction.thumbsUp' },
  { id: 'smile', icon: 'smile', labelKey: 'reaction.smile' },
];

const IDS = new Set(REACTIONS.map((reaction) => reaction.id));

/* Reactions that read best as a solid shape once the post is liked. */
const SOLID = new Set(['heart']);

/** The stored reaction id, always a valid one (falls back to "heart"). */
export function getReaction() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (IDS.has(value)) return value;
  } catch {
    /* storage can be unavailable */
  }
  return 'heart';
}

/** The icon name for the current reaction. */
export function reactionIcon() {
  const reaction = REACTIONS.find((item) => item.id === getReaction()) || REACTIONS[0];
  return reaction.icon;
}

/** Whether the current reaction should be filled in once the post is liked. */
export function reactionFills() {
  return SOLID.has(getReaction());
}

export function setReaction(id) {
  if (!IDS.has(id)) return;
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* storage can be unavailable */
  }
}
