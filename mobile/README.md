# PharmaFlow Rep Mobile

The representatives' app for **Android and iOS**, in Arabic and English. Run `pnpm install`, then `pnpm start`.

**Visits.** A visit is always saved in the phone's SQLite database first and sent from there. The app sends when a visit is saved, when it opens or returns to the front, when the connection returns, and every minute while something waits and the app is open. It does not send visits while it is closed, unless a shift is recording location. Each visit has its own id, so the server saves it once even when an answer is lost. A visit the server refuses stays visible with the reason, to be corrected or tried again.

**Without a connection.** The first sign-in needs one. After that the app keeps the plan, the active customers and the product names on the phone (`rep.offlineCopy`). Signing out removes them; unsent visits stay for the person who recorded them. A session lasts 8 hours; when it ends, recording continues and the app asks for the password before sending.

**Samples.** The visit form lists the batches the representative holds, the customer's remaining limit, and a place for the doctor to sign. The saved copy carries what this needs, and unsent visits on the phone count too. The checks are in `../shared/samples.ts`, which the web screens also use; `metro.config.js` lets the app read that folder. The samples have already changed hands when a visit is sent, so a limit that someone else used up meanwhile does not block it: the server saves the visit and marks it for the manager.

**Location** is recorded only between **Start shift** and **End shift**, after the disclosure is accepted: every 60 seconds, or every 15 within 200 metres of a planned stop. The phone's system has the final say on background work.

**Checks.** `pnpm check` checks types. `e2e/mobile-visits.authenticated.spec.ts` in the main project runs this app's own code in a browser against the real server, with stand-ins for the phone modules. It does not replace [a run on real phones](./DEVICE_E2E_HARNESS.md), which has not been done.
