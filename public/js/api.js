/** Thin fetch wrapper around the twenty API. */

import { localizeError } from './i18n.js';

export class ApiError extends Error {
  constructor(message, status, code = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request(method, path, body) {
  const init = { method, credentials: 'same-origin', headers: {} };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(localizeError('You appear to be offline.'), 0);
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    throw new ApiError(localizeError(data.error || 'Something went wrong.', data.code), response.status, data.code || '');
  }
  return data;
}

const qs = (params) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

/** Upload with real progress events (fetch cannot report upload progress). */
function uploadWithProgress(path, form, onProgress, options = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(options.method || 'POST', path);
    xhr.withCredentials = true;
    let settled = false;
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const failWith = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const failure = (message, status = 0, code = '') => new ApiError(localizeError(message, code), status, code);
    const abortError = () => {
      const error = new ApiError('Upload cancelled.', 0);
      error.name = 'AbortError';
      return error;
    };
    const signal = options.signal;
    if (signal && signal.aborted) {
      failWith(abortError());
      return;
    }
    let uploadFinished = false;
    const markUploadFinished = () => {
      if (uploadFinished || settled) return;
      uploadFinished = true;
      if (typeof options.onProcessing === 'function') options.onProcessing();
      else if (onProgress) onProgress(1);
    };
    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable || !onProgress) return;
      const ratio = event.loaded / event.total;
      if (ratio >= 1) {
        markUploadFinished();
        return;
      }
      onProgress(ratio);
    });
    xhr.upload.addEventListener('load', markUploadFinished);
    xhr.addEventListener('load', () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) succeed(data);
      else {
        const fallback = xhr.status === 413
          ? { error: 'That upload is too large for the server. Please choose a smaller file.', code: 'UPLOAD_TOO_LARGE' }
          : { error: 'Something went wrong.', code: '' };
        failWith(failure(data.error || fallback.error, xhr.status, data.code || fallback.code));
      }
    });
    xhr.addEventListener('error', () => failWith(failure('You appear to be offline.')));
    xhr.addEventListener('abort', () => failWith(abortError()));
    if (signal) {
      const onAbort = () => {
        try { xhr.abort(); } catch { /* ignore */ }
        failWith(abortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      xhr.addEventListener('loadend', () => signal.removeEventListener('abort', onAbort));
    }
    try {
      xhr.send(form);
    } catch (error) {
      failWith(failure(error?.message || 'Something went wrong.'));
    }
  });
}

export const api = {
  me: () => request('GET', '/api/auth/me'),
  accounts: () => request('GET', '/api/accounts'),
  switchAccount: (userId) => request('POST', '/api/accounts/switch', { userId }),
  removeAccount: (userId) => request('POST', '/api/accounts/remove', { userId }),
  signup: (data) => request('POST', '/api/auth/signup', data),
  login: (data) => request('POST', '/api/auth/login', data),
  logout: () => request('POST', '/api/auth/logout'),
  forgot: (data) => request('POST', '/api/auth/forgot', data),
  reset: (data) => request('POST', '/api/auth/reset', data),
  changePassword: (data) => request('POST', '/api/auth/password', data),
  updateProfile: (form) => request('PATCH', '/api/me', form),
  setPrivacy: (data) => request('PATCH', '/api/me/privacy', data),
  markReleaseSeen: (version) => request('POST', '/api/me/release-seen', { version }),
  checkUsername: (username) => request('GET', `/api/username/check${qs({ username })}`),
  changeUsername: (username) => request('PATCH', '/api/me/username', { username }),
  reorderProfile: (order) => request('POST', '/api/me/profile-order', { order }),
  createFavorite: (data) => request('POST', '/api/me/favorites', data),
  updateFavorite: (id, data) => request('PATCH', `/api/me/favorites/${id}`, data),
  deleteFavorite: (id) => request('DELETE', `/api/me/favorites/${id}`),
  reorderFavorites: (order) => request('POST', '/api/me/favorites/order', { order }),
  setFavoriteCover: (category, data) => request('PUT', `/api/me/favorite-covers/${category}`, data),
  deleteFavoriteCover: (category) => request('DELETE', `/api/me/favorite-covers/${category}`),
  setFavoriteItemCover: (id, data) => request('PUT', `/api/me/favorites/${id}/cover`, data),
  deleteFavoriteItemCover: (id) => request('DELETE', `/api/me/favorites/${id}/cover`),
  deleteAccount: (data) => request('DELETE', '/api/me', data),
  deactivateAccount: (password) => request('POST', '/api/me/deactivate', { password }),
  reactivateAccount: () => request('POST', '/api/me/reactivate'),
  requestExport: () => request('POST', '/api/me/exports'),
  exportStatus: (id) => request('GET', `/api/me/exports/${id}`),
  exportDownload: async (id) => {
    let response;
    try {
      response = await fetch(`/api/me/exports/${id}/download`, { credentials: 'same-origin' });
    } catch {
      throw new ApiError(localizeError('You appear to be offline.'), 0);
    }
    if (!response.ok) {
      let data = {};
      try { data = await response.json(); } catch { data = {}; }
      throw new ApiError(localizeError(data.error || 'Something went wrong.'), response.status);
    }
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const match = /filename="([^"]+)"/.exec(disposition);
    return { blob, filename: match ? match[1] : 'twenty-export.zip' };
  },

  searchUsers: (q) => request('GET', `/api/users${qs({ q })}`),
  profile: (username) => request('GET', `/api/users/${encodeURIComponent(username)}`),
  addFriend: (username) => request('POST', `/api/users/${encodeURIComponent(username)}/friend`),
  removeFriend: (username) => request('DELETE', `/api/users/${encodeURIComponent(username)}/friend`),
  removeFriendById: (id) => request('DELETE', `/api/friends/${Number(id)}`),
  friends: (username) => request('GET', `/api/users/${encodeURIComponent(username)}/friends`),
  friendRequests: () => request('GET', '/api/friend-requests'),
  muteUser: (username, hours) => request('POST', `/api/users/${encodeURIComponent(username)}/mute`, hours ? { hours } : undefined),
  unmuteUser: (username) => request('DELETE', `/api/users/${encodeURIComponent(username)}/mute`),
  mutes: () => request('GET', '/api/mutes'),
  feedPrefs: () => request('GET', '/api/me/feed-prefs'),
  setFeedPrefs: (data) => request('PUT', '/api/me/feed-prefs', data),
  resetFeedPrefs: () => request('DELETE', '/api/me/feed-prefs'),
  trendingHashtags: (limit) => request('GET', `/api/hashtags/trending${qs({ limit })}`),
  searchHashtags: (query, limit) => request('GET', `/api/hashtags/search${qs({ q: query, limit })}`),
  hashtag: (tag, params) => request('GET', `/api/hashtags/${encodeURIComponent(tag)}${qs(params)}`),
  followHashtag: (tag) => request('POST', `/api/hashtags/${encodeURIComponent(tag)}/follow`),
  unfollowHashtag: (tag) => request('DELETE', `/api/hashtags/${encodeURIComponent(tag)}/follow`),
  hashtagFollows: () => request('GET', '/api/me/hashtag-follows'),
  notifications: (params) => request('GET', `/api/notifications${qs(params)}`),
  markNotificationsRead: (ids) => request('POST', '/api/notifications/read', Array.isArray(ids) ? { ids } : {}),
  markNotificationRead: (id) => request('POST', `/api/notifications/${Number(id)}/read`),
  markNotificationUnread: (id) => request('POST', `/api/notifications/${Number(id)}/unread`),
  dismissNotification: (id) => request('DELETE', `/api/notifications/${Number(id)}`),
  clearNotifications: () => request('DELETE', '/api/notifications'),
  notificationCategories: () => request('GET', '/api/me/notification-categories'),
  setNotificationCategories: (categories) => request('PUT', '/api/me/notification-categories', { categories }),

  lookupMedia: (hash) => request('GET', `/api/me/media/lookup${qs({ hash })}`),
  mediaHealth: () => request('GET', '/api/me/media/health'),
  storage: () => request('GET', '/api/me/storage'),

  health: () => request('GET', '/api/health'),
  myReports: () => request('GET', '/api/me/reports'),
  createReport: (data) => request('POST', '/api/reports', data),
  reports: (status) => request('GET', `/api/reports${qs({ status })}`),
  updateReport: (id, data) => request('PATCH', `/api/reports/${Number(id)}`, data),
  moderateReport: (id, data) => request('POST', `/api/reports/${Number(id)}/actions`, data),
  myModeration: () => request('GET', '/api/me/moderation'),
  appeals: () => request('GET', '/api/appeals'),
  createAppeal: (data) => request('POST', '/api/appeals', data),
  moderationAppeals: (status) => request('GET', `/api/moderation/appeals${qs({ status })}`),
  decideAppeal: (id, data) => request('POST', `/api/moderation/appeals/${Number(id)}/decision`, data),
  moderationHistory: (params) => request('GET', `/api/moderation/history${qs(params)}`),
  creatorDashboard: (range) => request('GET', `/api/creator/dashboard${qs({ range })}`),
  creatorContent: () => request('GET', '/api/creator/content'),
  station: () => request('GET', '/api/station'),
  creatorStation: () => request('GET', '/api/creator/station'),
  updateCreatorStation: (data) => request('PUT', '/api/creator/station', data),
  uploadStationMedia: (form, onProgress, options = {}) => (
    typeof onProgress === 'function'
      ? uploadWithProgress('/api/creator/station/media', form, onProgress, {
          method: 'POST', signal: options.signal, onProcessing: options.onProcessing,
        })
      : request('POST', '/api/creator/station/media', form)
  ),
  deleteStationMedia: (id) => request('DELETE', `/api/creator/station/media/${Number(id)}`),
  creatorAnnouncements: () => request('GET', '/api/creator/announcements'),
  createAnnouncement: (data) => request('POST', '/api/creator/announcements', data),
  updateAnnouncement: (id, data) => request('PATCH', `/api/creator/announcements/${Number(id)}`, data),
  archiveAnnouncement: (id) => request('DELETE', `/api/creator/announcements/${Number(id)}`),
  announcements: () => request('GET', '/api/announcements'),
  appHealth: () => request('GET', '/api/app/health'),

  feed: ({ before, limit, mode, reposts, order, hashtag } = {}) => request('GET', `/api/posts${qs({ before, limit, mode, reposts, order, hashtag })}`),
  post: (id) => request('GET', `/api/posts/${id}`),
  createPost: (form) => request('POST', '/api/posts', form),
  createPostWithProgress: (form, onProgress, options = {}) =>
    uploadWithProgress('/api/posts', form, onProgress, { method: 'POST', signal: options.signal }),
  updateProfileWithProgress: (form, onProgress, options = {}) =>
    uploadWithProgress('/api/me', form, onProgress, { method: 'PATCH', signal: options.signal }),
  createNote: (caption, previewDisabled, meta) => request('POST', '/api/posts', { caption, previewDisabled: !!previewDisabled, ...(meta || {}) }),
  createArticle: (article, meta) => request('POST', '/api/posts', { article, ...(meta || {}) }),
  createPollPost: (poll, meta) => request('POST', '/api/posts', { poll, ...(meta || {}) }),
  editPost: (id, data) => request('PATCH', `/api/posts/${id}`, data),
  deletePost: (id) => request('DELETE', `/api/posts/${id}`),
  setPostVisibility: (id, hidden) => request('PATCH', `/api/posts/${id}/visibility`, { hidden: !!hidden }),
  hiddenPosts: () => request('GET', '/api/me/hidden-posts'),
  collaborators: (id) => request('GET', `/api/posts/${id}/collaborators`),
  addCollaborators: (id, usernames) => request('POST', `/api/posts/${id}/collaborators`, { usernames }),
  respondCollaboration: (id, accept) => request('POST', `/api/posts/${id}/collaborators/respond`, { accept: !!accept }),
  removeCollaborator: (id, username) => request('DELETE', `/api/posts/${id}/collaborators/${encodeURIComponent(username)}`),
  pinHome: (id) => request('POST', `/api/posts/${id}/pin-home`),
  unpinHome: (id) => request('DELETE', `/api/posts/${id}/pin-home`),
  uploadSong: (form) => request('POST', '/api/songs', form),
  deleteSong: (id) => request('DELETE', `/api/songs/${id}`),
  like: (id) => request('POST', `/api/posts/${id}/like`),
  recordView: (id) => request('POST', `/api/posts/${id}/view`),
  insights: (id) => request('GET', `/api/posts/${id}/insights`),
  postLikes: (id, params) => request('GET', `/api/posts/${id}/likes${qs(params)}`),
  getPresence: () => request('GET', '/api/me/presence'),
  setPresence: (data) => request('PUT', '/api/me/presence', data),
  getIdCard: () => request('GET', '/api/me/id-card'),
  updateIdCard: (data) => request('PATCH', '/api/me/id-card', data),
  userIdCard: (username) => request('GET', `/api/users/${encodeURIComponent(username)}/id-card`),
  searchLocations: (q) => request('GET', `/api/locations/search${qs({ q })}`),
  sessions: () => request('GET', '/api/me/sessions'),
  revokeSession: (id) => request('DELETE', `/api/me/sessions/${encodeURIComponent(id)}`),
  revokeOtherSessions: () => request('DELETE', '/api/me/sessions/revoke-others'),
  repost: (id, note) => request('POST', `/api/posts/${id}/repost`, { note }),
  unrepost: (id) => request('DELETE', `/api/posts/${id}/repost`),
  setComments: (id, enabled) => request('PATCH', `/api/posts/${id}/comments`, { enabled }),
  comments: (id) => request('GET', `/api/posts/${id}/comments`),
  addComment: (id, body, parentId) => request('POST', `/api/posts/${id}/comments`, parentId ? { body, parentId } : { body }),
  likeComment: (id, liked, reaction) => request('POST', `/api/comments/${id}/like`, reaction ? { liked, reaction } : { liked }),
  commentReactions: (id, params) => request('GET', `/api/comments/${id}/reactions${qs(params)}`),
  pinComment: (id, pinned) => request('POST', `/api/comments/${id}/pin`, { pinned }),
  deleteComment: (id) => request('DELETE', `/api/comments/${id}`),

  conversations: () => request('GET', '/api/conversations'),
  openConversation: (username) => request('POST', '/api/conversations', { username }),
  openSelfChat: () => request('POST', '/api/conversations/self'),
  deleteConversation: (id) => request('DELETE', `/api/conversations/${id}`),
  messages: (id, params) => request('GET', `/api/conversations/${id}/messages${qs(params)}`),
  sendMessage: (id, payload) => request('POST', `/api/conversations/${id}/messages`, payload),
  reactMessage: (id, reaction) => request('POST', `/api/messages/${id}/reaction`, { reaction }),
  pinMessage: (convId, messageId) => request('POST', `/api/conversations/${convId}/pin`, { messageId }),
  unpinMessage: (id) => request('DELETE', `/api/messages/${id}/pin`),
  typing: (id, typing) => request('POST', `/api/conversations/${id}/typing`, { typing }),
  editMessage: (id, body) => request('PATCH', `/api/messages/${id}`, { body }),
  deleteMessage: (id) => request('DELETE', `/api/messages/${id}`),
  deleteMessages: (ids) => request('POST', '/api/messages/delete', { ids }),
  markRead: (id) => request('POST', `/api/conversations/${id}/read`),
  muteConversation: (id) => request('POST', `/api/conversations/${id}/mute`),
  unmuteConversation: (id) => request('DELETE', `/api/conversations/${id}/mute`),
  pinChat: (id) => request('POST', `/api/conversations/${id}/pin-chat`),
  unpinChat: (id) => request('DELETE', `/api/conversations/${id}/pin-chat`),
  searchMessages: (id, q) => request('GET', `/api/conversations/${id}/search${qs({ q })}`),
  conversationMedia: (id, kind) => request('GET', `/api/conversations/${id}/media${qs({ kind })}`),
  savedMessages: () => request('GET', '/api/saved'),
  saveMessage: (messageId) => request('POST', '/api/saved', { messageId }),
  deleteSaved: (id) => request('DELETE', `/api/saved/${id}`),
  poll: (id) => request('GET', `/api/polls/${id}`),
  votePoll: (id, optionIds) => request('POST', `/api/polls/${id}/vote`, { optionIds }),
  closePoll: (id) => request('POST', `/api/polls/${id}/close`),
  resolveMentions: (names) => request('GET', `/api/mentions${qs({ names: names.join(',') })}`),
  linkPreview: (url) => request('GET', `/api/link-preview${qs({ url })}`),
};
