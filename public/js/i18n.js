/**
 * Tiny i18n layer. Flat dot-keys, RTL for Persian. Views call t('nav.home') at
 * render time; switching language re-renders.
 *
 * Each locale lives in its own module under ./i18n/ and is imported on demand,
 * so a visitor downloads only the language they are using. Locale files carry
 * English fallbacks for any missing key so t() behaves exactly as before.
 */

import { flowerCopy } from './i18n/flower-copy.js';
import { homeRefreshCopy } from './i18n/home-refresh-copy.js';

const STORAGE_KEY = 'twenty_lang';

function readStored() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

let lang = ['fa', 'fr'].includes(readStored()) ? readStored() : 'en';

const loaders = {
  en: () => import('./i18n/en.js'),
  fa: () => import('./i18n/fa.js'),
  fr: () => import('./i18n/fr.js'),
};
const loaded = new Map();
let langSeq = 0;

function loadDict(code) {
  if (!loaded.has(code)) {
    const pending = loaders[code]().then((mod) => ({ ...mod.default, ...flowerCopy[code], ...homeRefreshCopy[code] })).catch((error) => {
      loaded.delete(code);
      throw error;
    });
    loaded.set(code, pending);
  }
  return loaded.get(code);
}

let dict = await loadDict(lang);

export function getLang() {
  return lang;
}

export function isRtl() {
  return lang === 'fa';
}

export function locale() {
  if (lang === 'fa') return 'fa-IR';
  if (lang === 'fr') return 'fr-FR';
  return 'en-US';
}

export function t(key, vars) {
  let text = dict[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}

const errorKeys = {
  'Something went wrong on our side.': 'err.generic',
  'That push subscription is not valid.': 'err.pushInvalid',
  'Missing subscription endpoint.': 'err.pushMissing',
  'Notifications are not configured on this server.': 'err.pushNotConfigured',
  'You appear to be offline.': 'err.offline',
  'Please sign in first.': 'err.auth',
  'That username is already taken.': 'err.usernameTaken',
  'That is already your username.': 'err.usernameSame',
  'The creator account cannot be deleted.': 'err.creatorLocked',
  'Type your username to confirm.': 'err.confirmUsername',
  'This account is already closed.': 'err.accountClosed',
  'An account with that email already exists.': 'err.emailTaken',
  'Usernames use 3–20 letters, numbers or underscores.': 'err.usernameInvalid',
  'Please enter a valid email address.': 'err.emailInvalid',
  'Passwords need at least 8 characters.': 'err.passwordShort',
  'You cannot message yourself.': 'err.selfMessage',
  'You cannot add yourself.': 'err.selfFriend',
  'No user with that name.': 'err.noUser',
  'That post is gone.': 'err.postGone',
  'That profile does not exist.': 'err.profileMissing',
  'A comment cannot be empty.': 'err.emptyComment',
  'A note cannot be empty.': 'err.noteEmpty',
  'A message cannot be empty.': 'err.emptyMessage',
  'That file is too large.': 'err.tooLarge',
  'Attachments must be 15 MB or smaller.': 'err.attachmentTooLarge',
  'That image is too large. Please pick one under 1.8 MB.': 'err.tooLarge',
  'Please choose a JPG, PNG, GIF or WEBP image.': 'err.badImage',
  'Please choose an image.': 'err.chooseImage',
  'Too many attempts. Please wait a moment.': 'err.rateLimit',
  'Conversation not found.': 'err.convMissing',
  'The file is empty.': 'err.emptyFile',
  'Wrong username or password.': 'err.wrongLogin',
  'That username or recovery code is not correct.': 'err.resetInvalid',
  'Your current password is not correct.': 'err.wrongCurrent',
  'New passwords need at least 8 characters.': 'err.newPasswordShort',
  'Expected an upload.': 'err.expectedUpload',
  'That is not your post.': 'err.notYourPost',
  'That comment is gone.': 'err.commentGone',
  'You cannot remove that comment.': 'err.cannotRemoveComment',
  'Comments are disabled for this post.': 'err.commentsDisabled',
  'Only the post owner can change this.': 'err.onlyOwnerComments',
  'Carousel photos cannot be replaced one at a time.': 'err.carouselReplace',
  'A post can hold up to 10 photos.': 'err.tooManyPhotos',
  'A post can hold up to 20 photos.': 'err.tooManyPhotos',
  'That profile link is not a valid http or https address.': 'err.linkInvalid',
  'Only the creator can do that.': 'err.creatorOnly',
  'Only the creator can decide appeals.': 'err.creatorAppeals',
  'Only the creator can manage announcements.': 'err.creatorAnnouncements',
  'Only the creator can manage content.': 'err.creatorContent',
  'Only the creator can moderate reports.': 'err.creatorModerate',
  'Only the creator can review appeals.': 'err.creatorReviewAppeals',
  'Only the creator can review reports.': 'err.creatorReviewReports',
  'Only the creator can view moderation history.': 'err.creatorHistory',
  'Only the creator can view the dashboard.': 'err.creatorDashboard',
  'Choose something to report.': 'err.reportTarget',
  'Choose a reason for the report.': 'err.reportReason',
  'You cannot report your own content.': 'err.reportSelf',
  'You cannot report that message.': 'err.reportMessage',
  'That content is no longer available.': 'err.reportContentGone',
  'That account is no longer available.': 'err.reportAccountGone',
  'You are reporting too quickly. Please try again later.': 'err.reportRate',
  'Unknown report status.': 'err.reportStatus',
  'That report is gone.': 'err.reportGone',
  'The creator account cannot be moderated.': 'err.creatorImmutable',
  'Only reported posts can be removed directly.': 'err.removePostOnly',
  'Unknown moderation action.': 'err.moderationAction',
  'Choose a valid duration for this action.': 'err.moderationDuration',
  'Type the account username to confirm deletion.': 'err.moderationConfirmDelete',
  'That post is already removed.': 'err.postAlreadyRemoved',
  'That moderation decision is not available to appeal.': 'err.appealNotAvailable',
  'Add a message for your appeal.': 'err.appealMessage',
  'You have reached the appeal limit for today.': 'err.appealLimit',
  'You already have an appeal open for that decision.': 'err.appealOpen',
  'That appeal is gone.': 'err.appealGone',
  'That appeal has already been decided.': 'err.appealDecided',
  'Choose to accept or reject this appeal.': 'err.appealDecision',
  'Unknown dashboard range.': 'err.dashboardRange',
  'Add a title and message for the announcement.': 'err.announcementRequired',
  'That announcement is gone.': 'err.announcementGone',
  'Your account is restricted from posting or sending content right now.': 'err.restricted',
  'This account is suspended. You can still view your moderation history and submit an appeal.': 'err.suspended',
  // Creator Video Posts and Station
  'Please choose a video file.': 'err.videoNeed',
  'That video is too large. Please choose a file under 15 MB.': 'err.videoTooLarge',
  'That video is too large. Please choose a file under 25 MB.': 'err.stationVideoTooLarge',
  'That upload is too large for the server. Please choose a smaller file.': 'err.uploadTooLarge',
  'The upload could not be stored right now. Please try again.': 'err.uploadStorageFailed',
  'Malformed upload.': 'err.expectedUpload',
  'HEVC (H.265) video is not supported because many browsers cannot play it. Please export as H.264 (MP4 or MOV) and try again.': 'err.videoHevc',
  'Matroska (.mkv) is not supported. Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.': 'err.videoMatroska',
  'Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.': 'err.videoContainer',
  'Unsupported video codec. Please use H.264 in MP4 or MOV, or VP8/VP9 in WEBM.': 'err.videoCodec',
  'Unsupported audio codec. Please use AAC in MP4 or MOV, or Opus/Vorbis in WEBM.': 'err.videoAudio',
  'That video file could not be read. Please choose an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.': 'err.videoInvalid',
  'Only the creator can post videos.': 'err.videoCreator',
  'A post can hold only one video.': 'err.videoOne',
  'A video post needs one poster image.': 'err.videoPoster',
  'Video posts cannot include a music clip.': 'err.videoMusic',
  'Could not read the video duration. Please try another file.': 'err.videoDuration',
  'Video posts cannot be quoted.': 'err.videoQuote',
  'Station enabled must be true or false.': 'err.stationEnabled',
  'Station videos must be a list.': 'err.stationList',
  'That video is not available for the Station.': 'err.stationVideo',
  'Station items must be a list.': 'err.stationItemsList',
  'That item is not available for the Station.': 'err.stationItem',
  'Only the creator can add Station media.': 'err.stationUploadCreator',
  'Only the creator can manage Station media.': 'err.stationManageCreator',
  'Upload one video or one audio track at a time.': 'err.stationOneFile',
  'Choose whether to upload a video or an audio track.': 'err.stationKind',
  'Please choose a video or audio file.': 'err.stationChooseFile',
  'Give your track a name.': 'err.stationTrackTitle',
  'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.': 'err.stationAudioType',
  'That audio track is too large. Please pick one under 5 MB.': 'err.stationAudioTooLarge',
  'The Station is full. It can hold up to 100 MB of media; remove something first.': 'err.stationFull',
  'That Station media is gone.': 'err.stationMediaGone',
  'That is not your Station media.': 'err.stationMediaNotYours',
  'That upload is not valid. Check the file type and size and try again.': 'err.stationUploadInvalid',
  'That upload part is invalid. Please retry the upload.': 'err.stationUploadPartInvalid',
  'That upload part is larger than the 1 MB limit.': 'err.stationUploadPartTooLarge',
  'The upload is incomplete. Retry to send the remaining parts.': 'err.stationUploadIncomplete',
  'The uploaded file size does not match the declared size. Please upload it again.': 'err.stationUploadSizeMismatch',
  'This upload has expired. Please start the upload again.': 'err.stationUploadExpired',
  'The upload timed out. Please try again.': 'err.uploadTimeout',
  'That image is too large.': 'err.tooLarge',
  // Window of the Day
  'The window is not open right now.': 'window.errClosed',
  'You have reached the limit of 5 window photos for today.': 'window.errLimit',
  'That window photo is gone.': 'window.errGone',
  'That is not your window photo.': 'window.errNotYours',
  'That photo is too large. Please choose one under 1.8 MB.': 'window.errTooLarge',
  'Choose a photo from your window.': 'window.errChoose',
  'That window photo is already removed.': 'window.errRemoved',
  'Could not read that image.': 'window.errRead',
  'Please choose an image file.': 'window.errChoose',
  'That photo could not be prepared. Please choose another one.': 'window.errRead',
  // My Flower
  'You already have a flower growing.': 'flower.errActive',
  'Choose a valid flower.': 'flower.errSpecies',
  'You do not have a flower growing.': 'flower.errNone',
  'You already watered this flower today.': 'flower.errWatered',
  'This flower is already in bloom.': 'flower.errBloomed',
  'This flower cannot be watered right now.': 'flower.errNotWaterable',
  'This flower has not bloomed yet.': 'flower.errNotBloomed',
  'Choose a valid colour.': 'flower.errColor',
  'Choose a valid garden visibility.': 'flower.errVisibility',
  'This garden is private.': 'flower.errPrivate',
  'Choose whether to hide the creator badge.': 'settings.creatorBadgeInvalid',
  // Roll of 20
  'Choose a photo to add to your roll.': 'roll.errChoose',
  'Your roll is full. Publish or discard it before starting a new one.': 'roll.errFull',
  'That frame is not ready to view.': 'roll.errNotReady',
  'That frame is not in your roll.': 'roll.errFrameMissing',
  'Your roll is still filling up.': 'roll.errNotDeveloped',
  'A published roll cannot be changed.': 'roll.errPublished',
  'Your roll needs at least one frame.': 'roll.errEmpty',
  'There is no active roll.': 'roll.errNone',
  'Your roll is too long to publish.': 'roll.errTooLong',
};

const errorCodeKeys = {
  STATION_STORAGE_FULL: 'err.stationFull',
  UPLOAD_TOO_LARGE: 'err.uploadTooLarge',
  UPLOAD_STORAGE_FAILED: 'err.uploadStorageFailed',
  UPLOAD_INVALID: 'err.stationUploadInvalid',
  UPLOAD_PART_INVALID: 'err.stationUploadPartInvalid',
  UPLOAD_PART_TOO_LARGE: 'err.stationUploadPartTooLarge',
  UPLOAD_INCOMPLETE: 'err.stationUploadIncomplete',
  UPLOAD_SIZE_MISMATCH: 'err.stationUploadSizeMismatch',
  UPLOAD_EXPIRED: 'err.stationUploadExpired',
  UPLOAD_TIMEOUT: 'err.uploadTimeout',
  AUDIO_TOO_LARGE: 'err.stationAudioTooLarge',
  UNSUPPORTED_VIDEO: 'err.videoInvalid',
  VIDEO_TOO_LARGE: 'err.stationVideoTooLarge',
  WINDOW_CLOSED: 'window.errClosed',
  WINDOW_LIMIT_REACHED: 'window.errLimit',
  FLOWER_ACTIVE_EXISTS: 'flower.errActive',
  FLOWER_INVALID_SPECIES: 'flower.errSpecies',
  FLOWER_NONE: 'flower.errNone',
  FLOWER_ALREADY_WATERED: 'flower.errWatered',
  FLOWER_BLOOMED: 'flower.errBloomed',
  FLOWER_NOT_WATERABLE: 'flower.errNotWaterable',
  FLOWER_NOT_BLOOMED: 'flower.errNotBloomed',
  FLOWER_INVALID_COLOR: 'flower.errColor',
  GARDEN_INVALID_VISIBILITY: 'flower.errVisibility',
  GARDEN_PRIVATE: 'flower.errPrivate',
  CREATOR_BADGE_INVALID: 'settings.creatorBadgeInvalid',
  ROLL_FULL: 'roll.errFull',
  ROLL_NOT_READY: 'roll.errNotReady',
  ROLL_FRAME_MISSING: 'roll.errFrameMissing',
  ROLL_NOT_DEVELOPED: 'roll.errNotDeveloped',
  ROLL_PUBLISHED: 'roll.errPublished',
  ROLL_EMPTY: 'roll.errEmpty',
  ROLL_NONE: 'roll.errNone',
};

/** Translate a known server error, falling back to the original message. */
export function localizeError(message, code) {
  const key = errorKeys[message];
  if (key) return t(key);
  const codeKey = code && errorCodeKeys[code];
  return codeKey ? t(codeKey) : message;
}

export function applyDocumentLanguage() {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = lang === 'fa' ? 'rtl' : 'ltr';
  document.title = `${t('app.name')} — ${t('app.tagline')}`;
  const skip = document.querySelector('.skip-link');
  if (skip) skip.textContent = t('action.skip');
  const boot = document.querySelector('.boot-screen');
  if (boot) boot.setAttribute('aria-label', t('app.loading'));
}

/** Switch language. Resolves once the locale chunk is ready and the document
 *  language has been applied, so callers can re-render with the new strings. */
export async function setLang(next) {
  const target = ['fa', 'fr'].includes(next) ? next : 'en';
  const seq = ++langSeq;
  lang = target;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* storage can be unavailable */
  }
  try {
    const nextDict = await loadDict(lang);
    if (seq === langSeq) dict = nextDict;
  } catch {
    /* keep the previous dictionary if the locale chunk could not load */
  }
  if (seq !== langSeq) return;
  applyDocumentLanguage();
}

export function formatNumber(value) {
  try {
    return new Intl.NumberFormat(locale()).format(value);
  } catch {
    return String(value);
  }
}
