/** Thin fetch wrapper around the twenty API. */

import { localizeError } from './i18n.js';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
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
    throw new ApiError('You appear to be offline.', 0);
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    throw new ApiError(localizeError(data.error || 'Something went wrong.'), response.status);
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

export const api = {
  me: () => request('GET', '/api/auth/me'),
  signup: (data) => request('POST', '/api/auth/signup', data),
  login: (data) => request('POST', '/api/auth/login', data),
  logout: () => request('POST', '/api/auth/logout'),
  forgot: (data) => request('POST', '/api/auth/forgot', data),
  reset: (data) => request('POST', '/api/auth/reset', data),
  changePassword: (data) => request('POST', '/api/auth/password', data),
  updateProfile: (form) => request('PATCH', '/api/me', form),

  searchUsers: (q) => request('GET', `/api/users${qs({ q })}`),
  profile: (username) => request('GET', `/api/users/${encodeURIComponent(username)}`),
  addFriend: (username) => request('POST', `/api/users/${encodeURIComponent(username)}/friend`),
  removeFriend: (username) => request('DELETE', `/api/users/${encodeURIComponent(username)}/friend`),
  friends: (username) => request('GET', `/api/users/${encodeURIComponent(username)}/friends`),
  friendRequests: () => request('GET', '/api/friend-requests'),
  notifications: () => request('GET', '/api/notifications'),
  markNotificationsRead: () => request('POST', '/api/notifications/read'),

  feed: ({ before, limit } = {}) => request('GET', `/api/posts${qs({ before, limit })}`),
  post: (id) => request('GET', `/api/posts/${id}`),
  createPost: (form) => request('POST', '/api/posts', form),
  createNote: (caption) => request('POST', '/api/posts', { caption }),
  editPost: (id, data) => request('PATCH', `/api/posts/${id}`, data),
  deletePost: (id) => request('DELETE', `/api/posts/${id}`),
  uploadSong: (form) => request('POST', '/api/songs', form),
  deleteSong: (id) => request('DELETE', `/api/songs/${id}`),
  like: (id) => request('POST', `/api/posts/${id}/like`),
  comments: (id) => request('GET', `/api/posts/${id}/comments`),
  addComment: (id, body) => request('POST', `/api/posts/${id}/comments`, { body }),
  deleteComment: (id) => request('DELETE', `/api/comments/${id}`),

  conversations: () => request('GET', '/api/conversations'),
  openConversation: (username) => request('POST', '/api/conversations', { username }),
  deleteConversation: (id) => request('DELETE', `/api/conversations/${id}`),
  messages: (id, params) => request('GET', `/api/conversations/${id}/messages${qs(params)}`),
  sendMessage: (id, body, replyTo) => request('POST', `/api/conversations/${id}/messages`, replyTo ? { body, replyTo } : { body }),
  editMessage: (id, body) => request('PATCH', `/api/messages/${id}`, { body }),
  deleteMessage: (id) => request('DELETE', `/api/messages/${id}`),
  deleteMessages: (ids) => request('POST', '/api/messages/delete', { ids }),
  markRead: (id) => request('POST', `/api/conversations/${id}/read`),
};
