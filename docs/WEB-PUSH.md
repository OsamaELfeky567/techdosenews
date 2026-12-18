# Web push: our own stack, OneSignal retired

Last decided: 18 Dec 2026 (owner via main).

The site sends web push itself. The pieces are `js/push.js` (the opt-in card), `push-sw.js` (the service
worker), `sw.js` (the single service worker at scope `/`) and the `td-bot` worker, which stores the
subscriptions in KV and sends the payload-less push. `scripts/notify.mjs` calls
`POST /pushnotify` once per published article, and the worker dedupes on the article id so a retried run
cannot send the same article twice. The live subscriber count is `GET /push/count` and is also inside
`/stats` as `push.subscribers`.

**OneSignal is retired. Do not bring it back.** Reasons, in order:

1. It was the original path, but nothing on our side ever sent through it: the card collected
   subscriptions into an account with no sender, so the panel showed "Stuck before your first send"
   while the site looked like it had push. That is what confused the owner on 18 Dec 2026.
2. The self-hosted path was verified end to end on a real iPhone on 15 Dec 2026 (arrival and tap
   receipts), so it is the tested one.
3. Loading a third-party SDK adds a script on every page for a feature we already have, and the
   AdSense review is sensitive to extra third-party scripts.
4. `OneSignalSDKWorker.js` is kept only as a stub that unregisters itself and clears the old caches for
   installs that still hold it. Do not add logic there.

If push ever needs a vendor again, the decision has to come from the owner with a reason, and the SDK
must be geo/consent aware like the analytics loader is.
