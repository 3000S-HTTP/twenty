/**
 * Optional standalone Cloudflare Worker for the daily Window of the Day push
 * fan-out.
 *
 * Cloudflare Pages Functions have no cron trigger, so the Pages deployment
 * drains the fan-out lazily on API requests (bounded batches, claimed with a
 * compare-and-swap on window_days.push_cursor). If you want pushes to go out
 * even when nobody has the app open, deploy this tiny worker separately with a
 * cron trigger and the same D1 database. It is NOT part of the normal Pages
 * deploy and is not deployed automatically.
 *
 * Example `wrangler.toml` for this worker (keep it outside the Pages project
 * or in its own folder so the Pages build is not affected):
 *
 *   name = "twenty-window-cron"
 *   main = "worker/window-cron.js"
 *   compatibility_date = "2025-01-01"
 *   [vars]
 *   PUBLIC_ORIGIN = "https://twenty-20.pages.dev"
 *   [[d1_databases]]
 *   binding = "DB"
 *   database_name = "twenty"
 *   database_id = "94655c43-84de-436b-b5bc-a785d71a3343"
 *   [triggers]
 *   crons = ["*\/1 * * * *"]
 *
 * Required secrets (same values as the Pages project):
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
 *
 * Each scheduled run processes ONE bounded batch (WINDOW_PUSH_BATCH users) so
 * it stays inside the Workers Free limits (10 ms CPU, 50 subrequests). A cron
 * every minute drains two users per minute; each user's push is sent once
 * because the batch is reserved atomically in D1.
 */

import { onRequest, tickWindowPush } from '../functions/api/[[path]].js';

const DEFAULT_ORIGIN = 'https://twenty-20.pages.dev';

export default {
  async fetch(request, env, context) {
    const waitUntil = context && typeof context.waitUntil === 'function'
      ? context.waitUntil.bind(context)
      : undefined;
    return onRequest({ request, env, waitUntil });
  },

  async scheduled(_event, env, context) {
    const origin = String(env.PUBLIC_ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, '');
    const task = tickWindowPush(env, { origin }).catch(() => {});
    if (context && typeof context.waitUntil === 'function') context.waitUntil(task);
    else await task;
  },
};
