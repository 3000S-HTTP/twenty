/**
 * Shared, runtime-agnostic constants and pure helpers for the creator account,
 * reporting, moderation, warnings, restrictions, suspensions and appeals.
 *
 * Both backends (`server/api.js` on Node and `functions/api/[[path]].js` on
 * Cloudflare) and the browser client import from this file, so the vocabulary
 * and validation rules can never drift apart. Nothing here touches a database
 * or trusts client-supplied roles: creator checks always read the stored
 * `users.is_creator` flag of the authenticated row.
 */

/* The exclusive CREATOR identity. It is derived from the account row's
 * `is_creator` flag (a stable internal identity), never from a username or a
 * value supplied by a request body. */
export const CREATOR_ROLE = 'CREATOR';
export const USER_ROLE = 'USER';
export const isCreatorAccount = (user) => !!user && Number(user.is_creator) === 1;
export const roleFor = (row) => (Number(row && row.is_creator) === 1 ? CREATOR_ROLE : USER_ROLE);

/** SQL fragment selecting whether an account hides its creator badge. */
export function creatorHiddenSubquery(alias = 'u') {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error('Invalid SQL alias');
  return `COALESCE((SELECT hide_creator_badge FROM user_creator_settings WHERE user_id = ${alias}.id), 0)`;
}

/** Display-only creator identity. Permissions always use users.is_creator
 *  directly; this only decides whether another viewer may see the badge/role. */
export function creatorDisplay(isCreator, creatorHidden, viewerId, ownerId) {
  const visible = Number(isCreator) === 1
    && (Number(creatorHidden) !== 1 || (!!viewerId && Number(viewerId) === Number(ownerId)));
  return { isCreator: visible, role: visible ? CREATOR_ROLE : USER_ROLE };
}

/* Reporting ---------------------------------------------------------- */
export const REPORT_TARGETS = new Set(['post', 'comment', 'message', 'user', 'window']);
export const REPORT_REASONS = new Set([
  'spam', 'harassment', 'hate', 'violence', 'sexual', 'selfharm', 'misinformation', 'other',
]);
/* Stored report statuses stay unchanged for backward compatibility; the UI
 * labels them Pending / Under review / Action taken / Dismissed. */
export const REPORT_STATUSES = new Set(['open', 'reviewing', 'resolved', 'dismissed']);
export const ACTIVE_REPORT_STATUSES = ['open', 'reviewing'];
export const MAX_REPORT_NOTE = 500;
export const MAX_REPORT_EVIDENCE = 1500;
export const REPORT_HOURLY_LIMIT = 20;
export const REPORT_DAILY_LIMIT = 80;

/* Moderation actions ------------------------------------------------- */
export const MODERATION_ACTIONS = new Set([
  'under_review', 'warn', 'remove_post', 'restrict', 'suspend', 'delete_account', 'dismiss',
]);
export const APPEALABLE_ACTIONS = new Set(['warn', 'remove_post', 'restrict', 'suspend']);
export const REPORT_UPDATE_AUDIT_ACTIONS = new Set(['under_review', 'dismiss']);
/* Audit-only events stored in the same permanent moderation_actions log. */
export const AUDIT_ACTIONS = new Set([
  'report_update', 'appeal_submitted', 'appeal_under_review', 'appeal_accepted', 'appeal_rejected',
  'announcement_create', 'announcement_update', 'announcement_archive',
]);
export const MAX_MODERATION_NOTE = 1000;
export const MAX_MODERATION_REASON = 200;
/* Restriction durations are optional; no duration (or 0) means indefinite. */
export const MAX_DURATION_HOURS = 24 * 365 * 5;

/** Parse an optional duration in hours. Returns null for indefinite, a
 *  positive integer for a timed action, or undefined when the value is not a
 *  valid duration. */
export function parseDurationHours(value) {
  if (value === null || value === undefined || value === '' || value === 0 || value === '0' || value === 'permanent') {
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > MAX_DURATION_HOURS) return undefined;
  return Math.round(n);
}

/** The stored report status that corresponds to a moderation action. */
export function reportStatusForAction(action) {
  if (action === 'under_review') return 'reviewing';
  if (action === 'dismiss') return 'dismissed';
  return 'resolved';
}

/* Appeals ------------------------------------------------------------ */
export const APPEAL_TARGETS = new Set(['warning', 'restriction', 'suspension', 'post_removal', 'window_removal']);
export const APPEAL_STATUSES = new Set(['pending', 'under_review', 'accepted', 'rejected']);
export const FINAL_APPEAL_STATUSES = new Set(['accepted', 'rejected']);
export const MAX_APPEAL_MESSAGE = 1500;
export const MAX_APPEAL_DECISION = 1000;
export const APPEAL_DAILY_LIMIT = 5;

/** Appeal target type for an appealable moderation action, or null. Removing
 *  a Window of the Day photo uses the same moderation action but restores
 *  through the separate window_removals log so ids can never collide with
 *  post_removals. */
export function appealTargetForAction(action, targetType = '') {
  if (action === 'warn') return 'warning';
  if (action === 'restrict') return 'restriction';
  if (action === 'suspend') return 'suspension';
  if (action === 'remove_post') return targetType === 'window' ? 'window_removal' : 'post_removal';
  return null;
}

/* Announcements ------------------------------------------------------ */
export const MAX_ANNOUNCEMENT_TITLE = 120;
export const MAX_ANNOUNCEMENT_BODY = 4000;

/* Dashboard ranges --------------------------------------------------- */
export const DASHBOARD_RANGES = new Set(['7', '30', '90', 'all']);

/* Notifications that belong to moderation/account updates. */
export const MODERATION_NOTIFICATION_TYPES = [
  'report_update',
  'moderation_warning',
  'moderation_post_removed',
  'moderation_window_removed',
  'moderation_restricted',
  'moderation_suspended',
  'appeal_new',
  'appeal_update',
  'login_alert',
];
export const MODERATION_TYPE_CATEGORY = {
  report_update: 'account',
  moderation_warning: 'account',
  moderation_post_removed: 'account',
  moderation_window_removed: 'account',
  moderation_restricted: 'account',
  moderation_suspended: 'account',
  appeal_new: 'account',
  appeal_update: 'account',
  login_alert: 'account',
};

/* Account/moderation notices are mandatory: they are delivered regardless of
 * the recipient's optional notification category switches. */
export const MANDATORY_NOTIFICATION_TYPES = new Set([
  'report_update',
  'moderation_warning',
  'moderation_post_removed',
  'moderation_window_removed',
  'moderation_restricted',
  'moderation_suspended',
  'appeal_new',
  'appeal_update',
  'login_alert',
]);
export const isMandatoryNotificationType = (type) => MANDATORY_NOTIFICATION_TYPES.has(type);
