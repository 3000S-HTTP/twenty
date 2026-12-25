/**
 * Shared, runtime-agnostic constants for Roll of 20.
 *
 * Both backends import this file so the frame count, the per-frame byte cap
 * and the roll statuses can never drift apart.
 */

/** One active roll holds exactly this many frames. */
export const ROLL_SIZE = 20;

/** Each frame is client-compressed and re-encoded; the server enforces the
 *  same 1.8 MB ceiling as Window of the Day so one frame fits a single D1 row. */
export const ROLL_MAX_FRAME_BYTES = 1_800_000;

/** Frame upload keys carry this prefix; the public /img route refuses every
 *  roll_ key unless the frame's roll has been published. */
export const ROLL_KEY_PREFIX = 'roll_';

export const ROLL_STATUS = {
  collecting: 'collecting',
  developed: 'developed',
  published: 'published',
  discarded: 'discarded',
};

/** Statuses that occupy the single active-roll slot for an account. */
export const ROLL_ACTIVE_STATUSES = [ROLL_STATUS.collecting, ROLL_STATUS.developed];
