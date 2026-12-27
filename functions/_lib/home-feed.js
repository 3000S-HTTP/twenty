import { flowerBadgeSubquery } from '../../shared/flowers.js';
import { creatorHiddenSubquery } from '../../shared/moderation.js';

// Use the same audience and clock for ordering, the two-name preview and the
// people sheet. An expired temporary mute must not keep hiding a repost.
const audience = `WITH context(viewer, stamp) AS (VALUES (?, ?)),
  relationships AS (
    SELECT CASE WHEN requester_id = viewer THEN addressee_id ELSE requester_id END AS id, status
    FROM friendships, context WHERE requester_id = viewer OR addressee_id = viewer
  ),
  friends AS (
    SELECT viewer AS id FROM context UNION ALL SELECT id FROM relationships WHERE status = 'accepted'
  ),
  active_mutes AS (
    SELECT m.user_id, m.muted_id FROM mutes m
    LEFT JOIN mute_expiries e ON e.user_id = m.user_id AND e.muted_id = m.muted_id
    CROSS JOIN context WHERE (m.user_id = viewer OR m.muted_id = viewer)
      AND (e.expires_at IS NULL OR e.expires_at > stamp)
  ),
  hidden AS (
    SELECT id FROM users WHERE deactivated_at IS NOT NULL
    UNION ALL SELECT muted_id FROM active_mutes, context WHERE user_id = viewer
    UNION ALL SELECT id FROM relationships WHERE status = 'blocked'
  ),
  hidden_reposters AS (
    SELECT id FROM hidden
    UNION ALL SELECT user_id FROM active_mutes, context WHERE muted_id = viewer
    UNION ALL SELECT user_id FROM user_restrictions, context
      WHERE kind = 'suspension' AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at > stamp)
  )`;

// As with quotes, a mute in either direction suppresses the resharer's
// identity and note. Deleted accounts retain the ordinary deleted-user label.
function visibleReposts(mode, scope) {
  return `SELECT r.* FROM reposts r
    WHERE ${scope} AND r.user_id NOT IN (SELECT id FROM hidden_reposters)
      ${mode === 'friends' ? 'AND r.user_id IN (SELECT id FROM friends)' : ''}`;
}

const personColumns = `u.username, u.display_name, u.avatar, u.avatar_crop, u.deleted_at, u.is_creator,
  ${creatorHiddenSubquery('u')} AS creator_hidden, ${flowerBadgeSubquery('u')} AS flower_json`;

// Rank notes independently: the newest nonempty one can be outside the first
// two people, and prioritising the viewer must not prioritise their note.
function previewQuery(mode, ids) {
  const scope = `r.post_id IN (${ids.map(() => '?').join(',')})`;
  return `${audience}, visible AS (${visibleReposts(mode, scope)}), ranked AS (
    SELECT r.*,
      ROW_NUMBER() OVER (PARTITION BY post_id ORDER BY (user_id = viewer) DESC, created_at DESC, id DESC) AS pos,
      ROW_NUMBER() OVER (PARTITION BY post_id ORDER BY (note <> '') DESC, created_at DESC, id DESC) AS note_pos
    FROM visible r CROSS JOIN context
  )
  SELECT r.*, ${personColumns}
  FROM ranked r JOIN users u ON u.id = r.user_id
  WHERE r.pos <= 2 OR (r.note_pos = 1 AND r.note <> '')
  ORDER BY r.post_id, r.pos`;
}

export async function homeReposters({ all, livePostClause, personView }, { id, viewer, mode, cursor }) {
  const stamp = Date.now();
  const post = await all(`${audience} SELECT p.id FROM posts p WHERE p.id = ?
    AND p.user_id NOT IN (SELECT id FROM hidden) AND ${livePostClause('p')}`, viewer, stamp, id);
  if (!post.length) return null;
  // The viewer is always on page one. Continue from the last other person,
  // so a new repost at the top cannot shift people onto the next page.
  const limit = 30;
  const rows = await all(`${audience}, visible AS (${visibleReposts(mode, 'r.post_id = ?')})
    SELECT r.*, ${personColumns}
    FROM visible r JOIN users u ON u.id = r.user_id CROSS JOIN context
    ${cursor ? 'WHERE r.user_id <> viewer AND (r.created_at, r.id) < (?, ?)' : ''}
    ORDER BY (r.user_id = viewer) DESC, r.created_at DESC, r.id DESC LIMIT ?`,
  viewer, stamp, id, ...(cursor ? [cursor.at, cursor.id] : []), limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    users: page.map((row) => ({ ...personView(row, viewer), note: row.note, repostedAt: row.created_at })),
    nextCursor: rows.length > limit ? `${last.created_at}.${last.id}` : null,
  };
}

export async function homeFeed({ all, selectPosts, postView, livePostClause, personView }, options) {
  const { viewer, mode, showReposts, newestFirst, pinnedId, stamp, before, postId } = options;
  const limit = Math.trunc(options.limit);
  const order = newestFirst ? 'DESC' : 'ASC';
  const cmp = newestFirst ? '<' : '>';
  const args = [viewer, stamp];
  const scope = postId ? 'r.post_id = ?' : '1';
  if (postId) args.push(postId);
  const filters = [livePostClause('p'), 'p.user_id NOT IN (SELECT id FROM hidden)'];
  if (mode === 'friends') {
    filters.push(`(p.user_id IN (SELECT id FROM friends)${showReposts ? ' OR a.post_id IS NOT NULL' : ''})`);
  }
  if (mode === 'media') filters.push("p.image <> ''");
  if (mode === 'text') filters.push("p.image = ''");
  if (mode === 'tagged') filters.push('EXISTS (SELECT 1 FROM post_hashtags ph WHERE ph.post_id = p.id)');
  args.push(pinnedId);
  if (postId) { filters.push('p.id = ?'); args.push(postId); }

  // Page the grouped activity, never the individual reposts. The pin is an
  // extra item on page one only, subject to the same visibility/mode filters.
  let boundary = '';
  if (before) {
    const [first, second] = before.split(':');
    boundary = `WHERE pinned = 0 AND ${second === undefined ? `id ${cmp} ?` : `(activity_at, id) ${cmp} (?, ?)`}`;
    args.push(Number(first) || 0);
    if (second !== undefined) args.push(Number(second) || 0);
  }
  const rows = await all(`${audience},
    visible AS (${visibleReposts(mode, scope)}),
    activity AS (
      SELECT post_id, MAX(created_at) AS latest, COUNT(*) AS repost_count FROM visible GROUP BY post_id
    ),
    candidates AS (
      SELECT p.id, CASE WHEN p.id = ? THEN 1 ELSE 0 END AS pinned,
        ${showReposts ? 'MAX(p.created_at, COALESCE(a.latest, p.created_at))' : 'p.created_at'} AS activity_at,
        COALESCE(a.repost_count, 0) AS repost_count
      FROM posts p LEFT JOIN activity a ON a.post_id = p.id WHERE ${filters.join(' AND ')}
    ),
    home_page AS (
      SELECT * FROM candidates ${boundary}
      ORDER BY pinned DESC, activity_at ${order}, id ${order} LIMIT ?
    )
    ${selectPosts(true)} JOIN home_page hp ON hp.id = p.id
    ORDER BY hp.pinned DESC, hp.activity_at ${order}, hp.id ${order}`,
  ...args, limit + 1 + (pinnedId && !before ? 1 : 0), viewer, viewer);

  const size = limit + (rows[0]?.id === pinnedId ? 1 : 0);
  const posts = rows.slice(0, size).map((row) => ({
    ...postView(row, pinnedId, viewer), activityAt: row.activity_at,
  }));
  const last = posts.at(-1);
  const nextBefore = rows.length > size ? `${last.activityAt}:${last.id}` : null;
  const byId = new Map(posts.filter((post) => post.repostCount).map((post) => [post.id, post]));
  if (showReposts && byId.size) {
    const ids = [...byId.keys()];
    const people = await all(previewQuery(mode, ids), viewer, stamp, ...ids);
    for (const row of people) {
      const post = byId.get(row.post_id);
      const author = personView(row, viewer);
      if (row.pos <= 2) (post.reposters ??= []).push(author);
      if (row.note_pos === 1 && row.note) post.latestRepostNote = { author, text: row.note };
    }
  }
  return { posts, nextBefore, mode, showReposts, newestFirst };
}
