# Mochi — Desktop Email Client (Tauri)

## Role

You are a senior Rust desktop application engineer specializing in Tauri, web interfaces, secure OAuth authentication, email clients, cross-platform development, and performance optimization.

Your task is to build **Mochi** as a desktop application with **[Tauri 2](https://tauri.app/)**: Rust for everything that touches mail, accounts and storage, and React with [shadcn/ui](https://ui.shadcn.com/) for the interface.

The first version used CPUI. It moved to Tauri on 2026-12-24 for a more customizable interface, animation, and newsletters in their original look, at the cost of memory. Make incremental, testable changes.

## 1. Project Goals

Mochi is a lightweight desktop email client that aggregates 2–10 Gmail accounts into one application.

Target platforms:
- Windows
- macOS

Primary goals:
1. Low memory consumption and fast startup.
2. A modern email-client interface.
3. Secure multi-account Gmail integration.
4. Lazy loading: fetch message bodies when users open messages rather than preloading all content.
5. Maintainable architecture that supports future features.
6. Reliable builds and measurable performance.

The intended UI includes:
- Sidebar with account selection and navigation.
- Inbox with a message list.
- Message reader panel.
- Loading, empty, error, and authentication states.
- Settings and account-management views.

Do not sacrifice essential email readability merely to reduce binary size or memory usage.

## 2. Mandatory First Step: Check the Starting Point

Before modifying files:

1. Inspect whatever is in the repository at that time; do not overwrite work that has been added since this plan was written.
2. Confirm the toolchain: Rust 1.89 or later and Node.js 22 or later, plus the MSVC build tools on Windows or Xcode command line tools on macOS.
3. Check the current Tauri 2 release and its changelog. Keep the `tauri` crate and `@tauri-apps/api` on the same minor version, or the build stops.
4. Produce a concise implementation plan with risks and acceptance criteria.

If a required file, credential, or external service is unavailable, continue with the parts that can be implemented and clearly document the limitation.

## 3. Target Architecture

Separate the application into UI, core logic, and infrastructure.

Suggested logical modules:

- The interface, in `src/`: React components, and what is selected or being loaded.
- Commands: the only way from the interface to Rust.
- `gmail`: Gmail API client and message operations.
- `auth`: OAuth 2.0 login, token persistence, refresh, and logout.
- `storage`: SQLite persistence and migrations.
- `accounts`: Multi-account management and account isolation.
- `email`: Message models, MIME parsing, and content handling.
- `tasks`: Background operations and cancellation where appropriate.

Create a module only when a phase needs it, rather than creating unnecessary abstractions.

Keep Gmail, OAuth, and database logic in Rust and independent of Tauri wherever practical. Tokens never reach the interface.

Use typed Rust models, explicit error handling, and asynchronous network operations. Never block the UI thread with network requests or expensive parsing.

Avoid introducing a complex architecture without a demonstrated need.

## 4. UI Requirements

How Tauri shapes the code:
- Commands that use the network or the database run on threads where they may block, never on the main thread.
- The interface loads data with React Query, keyed by account, folder and message, so an answer can only appear where it belongs.
- Use the components and color variables of shadcn/ui before writing new ones.
- The window gets only the permissions its title bar needs (`src-tauri/capabilities/main.json`).

Implement a modern desktop layout with:

### Sidebar
- Account switcher supporting multiple Gmail accounts.
- Inbox and other supported folders.
- Clear visual indication of the active account and selected folder.

### Message List
- Sender.
- Subject.
- Short preview.
- Date or time.
- Read/unread state.
- Loading and empty states.

### Message Reader
- Open a selected message.
- Display sender, subject, date, and message body.
- Show a loading state while fetching the message.
- Display useful errors and provide a retry action.
- Support plain-text messages first.

Design the interface for desktop window resizing and reasonable accessibility.

Use mock data for initial UI development so the interface can be tested without Google credentials or network access.

Do not hardcode Gmail account data into the UI.

## 5. HTML Email Strategy

Email bodies are untrusted content. Do not execute arbitrary HTML or scripts inside the application's privileged context.

First, implement reliable plain-text rendering and MIME parsing.

Show HTML messages in an isolated frame, with their original look. Do not implement a custom HTML/CSS engine.

For that frame:
If a WebView is necessary:
- Keep it separate from privileged application functionality.
- Disable unnecessary scripting and privileged bridge access.
- Prevent untrusted email content from accessing application secrets or invoking native commands.
- Handle remote images and external resources conservatively.
- Sanitize or constrain content using a well-maintained solution.
- Document the security model and limitations.

Do not claim full Gmail-compatible rendering until it has been tested against representative email samples.

## 6. Gmail and OAuth Requirements

Requirements:
- Use the official Gmail API.
- Request only the OAuth scopes required for supported functionality.
- Implement secure token storage using the operating system's credential store where supported.
- Support token refresh and clear authentication errors.
- Keep accounts isolated so messages and tokens cannot be accidentally mixed.
- Support adding and removing accounts.
- Avoid downloading full message bodies until a message is opened.
- Use pagination for message lists.
- Handle rate limits, network errors, expired tokens, and API failures.

Never hardcode client secrets, access tokens, refresh tokens, or credentials in source code or logs.

Verify the appropriate OAuth flow for a native desktop application. Do not assume a client secret embedded in a desktop binary can remain confidential.

If credentials are missing, implement and test the relevant components with mocks where possible.

## 7. SQLite and Caching

Persist only the metadata and cache required for the product's behavior.

Requirements:
- Store account-associated message metadata.
- Avoid unnecessary full-body caching.
- Use database migrations for schema changes.
- Handle database errors explicitly.
- Keep blocking database operations off the UI thread when they could affect responsiveness.
- Ensure data remains associated with the correct Gmail account.

Do not introduce offline-first behavior because offline access is not a current requirement.

## 8. Performance Engineering

Performance is a product requirement, not an assumption.

Measure:
- Idle RAM consumption.
- RAM with 10 accounts configured.
- Startup time.
- Time to display the inbox.
- Time to open a message from cache.
- UI responsiveness during network requests.
- Release binary size.

Use repeatable tests on the same machine and operating system when comparing one Mochi build with another.

Initial performance targets:
- Idle RAM: under 100 MB. Set for CPUI; not met with Tauri, see section 13. To be decided again.
- RAM with 10 accounts configured: under 200 MB. As above.
- Startup time: under 2 seconds.
- Cached message opening: p95 under 300 ms.

These are provisional targets, not verified results. Record actual results and explain deviations.

Do not claim a performance improvement without measurements.

## 9. Implementation Strategy

Work incrementally in the following order:

Phase A — Project setup
- Create the project and verify that an empty window builds and runs.

Phase B — Prototype with mock data
- Build the application shell: sidebar, message list, and reader.
- Implement account switching, message selection, and loading, empty, and error states with retry.
- Test the interface without a display.

Phase C — Core logic
- Add the message models, SQLite storage, and migrations, independent of the interface.
- Add unit tests for core behavior, including account isolation.

Phase D — Gmail integration
- Implement OAuth login, credential storage, token refresh, and account management.
- Connect the interface to the Gmail service.
- Implement lazy body loading, pagination, and error handling.
- Test multiple accounts.

Phase E — Security and email rendering
- Validate OAuth handling, credential storage, account isolation, MIME parsing, and HTML rendering decisions.

Phase F — Cross-platform validation
- Build and test on Windows 10 or later.
- Validate macOS 13 or later using a real macOS environment or CI runner.
- Document any platform-specific limitations.

Phase G — Benchmark and release decision
- Measure the metrics in section 8 against their targets.
- Report measured performance, missing functionality, and remaining risks.
- Recommend whether Mochi is ready to release.

Main framework risk: the interface runs in the WebView of the system, WebView2 on Windows and WKWebView on macOS, so it must be checked on both.

## 10. Engineering Rules

- Read existing files before editing them.
- Prefer small, reviewable changes.
- Avoid unnecessary dependencies.
- Pin compatible dependency versions where appropriate.
- Follow Rust and TypeScript formatting and linting conventions.
- Use `cargo fmt --check`, `cargo clippy`, `cargo test`, `npm test`, `npm run build`, and relevant platform-specific build checks when available.
- Add tests for newly implemented logic.
- Never fabricate test results.
- Never report a build as successful unless the relevant command actually succeeds.
- Never overwrite user data or credentials.
- Never commit secrets.
- Keep documentation synchronized with actual implementation.

If a command fails, inspect the failure, fix it when practical, and rerun the command. Clearly report unresolved failures.

## 11. Definition of Done

A phase is complete only when:
1. Its implementation exists in the repository.
2. Relevant tests or verification steps have actually been run.
3. The results are documented.
4. Known limitations are explicit.
5. The next phase can proceed without relying on undocumented assumptions.

For the initial task, completion means:
- The project builds and opens a window.
- A prototype using mock data has been implemented or a concrete blocker has been identified.
- Build and test results have been recorded.
- The next implementation steps are clear.

## 12. Final Report

At the end of each work session, report:

1. What you inspected.
2. What you changed.
3. Files created, modified, or removed.
4. Commands executed and their actual results.
5. Tests passed and failed.
6. Current application limitations.
7. Security concerns.
8. Actual performance measurements, if available.
9. The next recommended task.

Start with section 2, then Phase A.

## 13. Status

Phases A to D are complete on Windows 11, first with CPUI and since 2026-12-24 with Tauri. One real account was signed in. Several real accounts are still to be checked.

Working on it:
- Run with `npx tauri dev`. Build with `npx tauri build --no-bundle`, which writes `src-tauri/target/release/mochi.exe`, or with `--bundles nsis` for the installer too. A running `mochi.exe` must be quit first, from its icon near the clock.
- `npm run dev -- --mode mock` shows the interface with made-up mail at http://localhost:1420, in any browser. `#welcome` shows it without an account and `#read` with everything read. `npm run demo` builds the same interface with the mail of `src/demo.ts` into `website/public/demo`, for people to try on the website. Run it again when the interface has changed.
- Test with `npm test` (48 tests) and, in `src-tauri`, `cargo test` (47 tests, and two that need `-- --ignored`: one shows a real notification, one asks the internet for real logos). All pass; `cargo fmt --check`, `cargo clippy` and `tsc` are clean.
- The CPUI version is in `backup/cpui-2026-12-24`, with its program.
- GitHub checks the libraries in `package-lock.json` and `Cargo.lock` against known vulnerabilities (Dependabot alerts, on since 2026-12-24). It only warns, and changes nothing by itself.

Rust, in `src-tauri/src`:
- `main.rs`: the window and the commands. `service.rs` joins Gmail and the storage through its `Server` trait, without Tauri.
- Sign-in, in `auth.rs`: OAuth for desktop apps in the system browser, with PKCE, a random state and a redirect to 127.0.0.1, where `signed-in.html` says how it went, without scripts. The scopes are `gmail.modify`, needed to mark messages read, star, archive and delete them, and to send, and `userinfo.profile` for the name and picture of the account, which Mochi works without. They are asked for at each sign-in only and saved in the database, so a new picture shows after signing in again.
- The Google client is read from `oauth-client.json` in the app data folder. Without that file, Mochi takes the one it was built with: `npm run release` hands the developer's file to `build.rs` (`MOCHI_CLIENT`), which puts it in the program under a random key. That only keeps it from being read or searched for, as no program can hide it from those who take it apart; Google expects this of desktop apps, and it opens nobody's mail. Without the secret, Google refuses (tried on 2026-12-25). If someone misuses it, add a new secret in Google's console, release a version with it, and turn off the old one once most have updated. Never put the file in the repository.
- Refresh tokens are in Windows Credential Manager or the macOS keychain (`credentials.rs`), access tokens in memory only. Removing an account deletes both and its saved mail, then asks Google to revoke the token.
- Gmail, in `gmail.rs`: 50 messages a page, 8 requests at a time. Busy answers are retried 3 times with growing waits. Bodies load when a message is opened, which also marks it read in Gmail.
- New mail, in `watch.rs`: while Mochi runs, with or without its window, it asks for the ids in each inbox every minute (5 units), and for details only of ids it does not know. New messages go to the window, which puts them on top of the list. The first look after the start notifies of nothing.
- Notifications, in `notify.rs`: one for each unread new message, or one for all if there are more than 3. Selecting one opens the message. They are on unless turned off in Settings, for all accounts or for one. An account that Google signed out is told about once. Windows takes the name and icon from `HKCU\Software\Classes\AppUserModelId\mail.mochi.desktop`, which Mochi writes at each start.
- Background, in `main.rs`: closing the window only hides it, and Mochi goes on until “Quit Mochi” in the menu of its icon near the clock. Without that icon, or if its storage does not open, closing ends it, so that it never runs unseen without a way back. Starting it again shows the window that is there (`tauri-plugin-single-instance`, kept at 2.4 as 2.5 needs Tauri 2.12). What another program passes along is ignored. The page is hidden along with the window, or it goes on drawing: hidden, Mochi uses 0.2 to 0.4 % of a processor core once it has settled, and about 150 MB of private memory (2026-12-24).
- Starting with the computer, in `autostart.rs`: off until chosen in Settings. It is a value in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` that starts Mochi with `--background`, without its window. What the user turns off in Task Manager shows as off. If `mochi.exe` is moved, it has to be chosen again.
- Installer: NSIS, for one user and without administrator rights, in `%LOCALAPPDATA%\Mochi`. It is not signed. `installer.nsh` adds what the uninstaller of Tauri does not know: starting with the computer, the name for notifications and, if the user wants the data deleted, `Mochi Mail` in the app data folder. For that it first runs `mochi.exe --forget`, which signs out of all accounts, as the tokens are in the credential store.
- Folders are labels, and `Folder` in `mail.rs` says which messages belong to each. Gmail has no label for the archive, so it is a search for what is not in the inbox, sent or a draft (`ARCHIVE` in `gmail.rs`). Spam and Trash have to be asked for with `includeSpamTrash`.
- Changes to messages (read, starred, important, spam, archived, deleted) are one command, `change`, which sets labels with `messages.modify`, or `messages.batchModify` for several (50 units for up to 1,000). Deleting adds `TRASH`, which Google's guide to labels allows, so that Undo can put back exactly what was there. Gmail empties Spam and Trash after 30 days. Mochi cannot delete for good, which would need the scope for all of Gmail. A list that was asked for before a change gets the change applied in `service.rs`.
- Sending, in `draft.rs`: writes the text with checked addresses, as plain text and, if it has formatting, also as HTML (`multipart/alternative`), and no text the user or a sender wrote can add a header. Gmail adds the date and the id. A reply names the message it answers and its thread. If Gmail's answer does not tell whether a message was sent, Mochi does not send it again but says to look in Sent.
- Files: a message is uploaded to Gmail as it is, with up to 25 MB of files. The window reads the files the user chose and hands them to Rust. Received files are saved by `files.rs` in the Downloads folder, under a name made safe, never over another file, and marked as coming from the internet so that Windows warns before it runs them. Mochi never opens them; “Show” only selects one in its folder.
- Forwarding: the window sends only where the files are, as `original`, and Rust takes them from Gmail when the message is sent. If one is gone, nothing is sent.
- Verified senders, in `brand.rs`: the badge means what Gmail's blue one does, that the owner of the domain proved that it owns the logo (BIMI with a Verified Mark Certificate). Gmail does not tell programs: none of 150 real messages had its result (2026-12-24). So Mochi takes Gmail's word only for where a message is from (`Authentication-Results`, DMARC passed with a policy of reject or quarantine), looks up the record of the domain at `dns.google`, and checks the certificate itself: the chain to the roots in `src/brand/`, its dates, its use for logos, the domain, and that the mark is registered. The logo shown is the one in the certificate. The roots are from the websites of the issuers; those of DigiCert and SSL.com were compared with the fingerprints published there.
- Badges are looked up as mail is listed, never when a message is opened, and only for the domain itself, never one below it: a sender could otherwise tell who opened what. Not for spam. The answers are kept until Mochi is quit. Not checked: whether a certificate was taken back before its end, and logos that are only on a domain below or under a selector. Common Mark Certificates get no badge, as in Gmail.
- Updates, in `update.rs`: at each start and once a day, Mochi asks for `latest.json` in the newest public release of `Mifuyuu/Mochi-Website`. If it names a later version, a button above Settings and one in them install it, which closes Mochi and opens it again. By itself, Mochi installs it only while its window is closed and no message is being written, and then stays without a window. “Update automatically” in Settings turns off both looking and installing; it is on at first. The installer has to be signed for exactly that version (`requireSignedVersion`), so neither a changed nor an old one is accepted. `npm run release` builds, signs and, with `--draft`, uploads it. It also writes the licenses of everything inside to `src-tauri/licenses.txt` (`licenses.mjs`), which the installer puts next to the program, and keeps the paths of the developer's computer, with the name of the account, out of the program. The private key is in `~/.tauri/mochi.key` on the developer's computer, without a password: never put it in a repository, and keep a copy elsewhere. If it is lost, copies already installed cannot be updated any more. The updater is kept at 2.12, as 2.14 needs Tauri 2.12.
- False senders: the address shows in full on a line of its own, and characters that hide or turn text are removed from names (`one_way` in `email.rs`). A note warns if the name contains an address of another domain (`claimed` in `format.ts`), or if DMARC failed or nothing passed in Gmail's `Authentication-Results` (`is_doubtful` in `brand.rs`). Forwarded mail and lists can cause it too, so it says what was found and no more.
- Search asks Gmail (`q`), so its operators work. It covers all mail of one account, but Spam and Trash only if the search names them, such as `in:spam` or `in:anywhere`. Gmail does that by itself, without `includeSpamTrash` (tried with real accounts on 2026-12-27), and `asksFor` in `search.tsx` lets the list show them. It starts with Enter rather than each letter, as a page of results costs about 1,000 units, and is not saved.
- Bodies, in `email.rs`: finds the HTML, or the plain text if there is none, and the pictures that came with the message.
- Storage, in `storage.rs`: accounts, message details, folders and settings in SQLite, keyed by account. Bodies are not stored, and only the first page of each folder is. Senders, recipients, subjects, previews, the message being written, and the addresses, names and pictures of the accounts are encrypted (`vault.rs`, AES-256-GCM); its random key is in the credential store, next to the tokens. If that key is gone, messages come again from Gmail, the message being written is lost and the user has to sign in again. If the store does not answer, Mochi does not start, rather than make a new key. To change the schema, add a migration at the end of `MIGRATIONS`; never change an old one.
- App data is in `%LOCALAPPDATA%\Mochi Mail`, or `~/Library/Application Support/Mochi Mail` on macOS. The WebView keeps its own files in a folder called `mail.mochi.desktop`.

Interface, in `src`:
- shadcn/ui with its default neutral colors. The theme is chosen in Settings under “Appearance”: System, which it is at first, Dark or Light. Rust sets it on the window and saves it, and CSS follows with `prefers-color-scheme`. Meanwhile a band of light with waves goes over the window (`sweep.ts` paints it with few pixels, which the browser smooths; `sweep.css`), but not for those who asked their system for less motion. The look is after the one in OpenBot, whose license does not allow its code here, so none of it was used.
- The menu of the browser is turned off everywhere, also in text fields and in messages, as the user chose; copying and pasting there is done with the keys. What a button does is told by `tip.tsx`, never by `title`, which the browser would show in its own way.
- The title bar and window buttons are drawn by the app. Minimize, maximize, restore and close are used through Tauri.
- Saved messages show while a folder loads. If loading fails, the error shows instead, as offline use is not a goal. The next page loads when the end of the list comes into view.
- On Windows, WebView2 draws shapes without the graphics card (`BROWSER` in `main.rs`), as their edges were jagged on screens at 100 %.
- The buttons above an open message star it, mark it as important or unread, or move it to the archive, Spam, Trash or back to the inbox. The list changes at once, and back if Gmail refuses. Moving can be undone for 8 seconds. A message that loses its star stays in Starred until a refresh, and so in Important. Gmail marks many messages as important by itself.
- Pictures from the web stay hidden in Spam, also if the setting shows them, until the user asks.
- Several messages are selected in `message-list.tsx`, with ticks, Ctrl, Shift or Ctrl+A. The keys and the buttons above the list are about the selection, or else about the open message. A right-click opens a menu with the same actions, about the message under it, or about the selection if it is one of those. Opening a message ends the selection. “All” is what is loaded, never the whole mailbox.
- Keys, in `shortcuts.ts`: Delete, E (archive), S (star), I (important), J (spam), U (read or unread), R (reply), F (forward), Ctrl+N, Ctrl+A, Esc and `/` (search). They go by their place on the keyboard when it types another script, such as Thai, and do nothing while the user writes. The frame of a message passes them on, except Ctrl+A.
- Writing, in `composer.tsx`: new messages, Reply, Reply all and Forward, one at a time, in a panel that stays while other mail is read. It can be made larger. What is being written is kept on this computer until it is sent, discarded, or its account is signed out. Of its files only the names are kept, so they have to be chosen again after Mochi was closed, and it cannot be sent before that.
- Formatting, in `editor.tsx`: bold, italic, underline, strikethrough, lists, quotes and links, made by the browser with `execCommand`. That is marked as old but has no successor, and it keeps undo working; a library would replace it only if a browser drops it. `rich-text.ts` cleans what is pasted, as it is edited inside the page of Mochi and not in a frame, and cleans it all again before it is sent. It allows no styles, pictures or other tags. Mail without formatting is sent as plain text only.
- The search bar, in `search.tsx`, sits in the title bar. Under it are hints for the words that Gmail knows, which only fill in the text. The rest of the title bar still drags the window.
- An account shows its name and picture (`account-picture.tsx`), and its address where two have the same name. One that signed in before 2026-12-24 has neither, and Settings offers to sign in again.
- Settings, in `settings.tsx`: notifications, starting with the computer, updates and the version, whether Mochi is shown, and signing out of an account, which also deletes what was saved of it.
- Mochi, in `mochi.tsx`: egg-colored in both themes, drawn flat with an outline and without pink cheeks, as the user chose, while the logo stays in one color. Its eyes follow the pointer, it squishes when clicked with a short sound from `sound.ts`, melts and gets dizzy for 4 s when clicked 5 times in a row, and it sleeps when the loaded inbox is read. Asleep, it breathes, at 15 pictures a second and only while the window has the focus: at the full 60 it took a third of a processor core. The clear shape around its body keeps a thin line from showing at 100 % while it moves. It is only where no message is open, respects the system setting for less motion, and can be hidden in Settings.
- Logo: `assets/logo.svg` (one color) and `assets/icon.svg` (tile). `mochi.tsx` draws the same shape. After a change, run `npx tauri icon assets/icon.svg -o src-tauri/icons`, then `python assets/icon.py`, which draws the icons of Windows, also those near the clock, at each size.
- The “Sign in with Google” button follows Google's branding rules: `assets/google.png` is its official logo, only made smaller. Do not recolor it.

Security of HTML mail:
1. DOMPurify removes scripts, forms, frames and anything that loads, in a document that is never shown (`html.ts`).
2. The message is shown in a sandboxed frame without scripts, forms, windows or navigation, under a policy that allows no network address at all.
3. The policy of the app itself allows no network address either, and Rust refuses to take the window to another site or to open new windows.
- The frame has the origin of the app, so that the app can handle clicks and fill in pictures. This is safe only while scripts are off: never add `allow-scripts` to it.
- Pictures from the web show only when the user asks for them in a message, or turns them on for all in Settings (off at first, as the user chose on 2026-12-24 with other people in mind). Once they load, senders can tell that a message was opened, and see the internet address of the user unless the Worker below is set up. Pictures that came with the message always show. Rust fetches those on the web (`web.rs`) without cookies or a referrer, up to 20 MB each, and never from addresses in the local network.
- Pictures on the web that are at most 2 by 2 pixels, or hidden, are not loaded: they are there to track. A tracker in a normal picture still works.
- The Worker, in `worker/`, fetches pictures from Cloudflare instead, so senders do not see the user's internet address. `npm run worker` puts it in the user's own Cloudflare account and writes `picture-proxy.json`, with its address and key, to the app data folder. Mochi reads that file for every picture. If the Worker fails or the file is damaged, pictures stay hidden; Mochi never falls back to loading them directly. Without the file, it loads them directly.
- Cloudflare then sees which pictures are loaded, and tells every sender the workers.dev name of the account (`CF-Worker`), so that name should not say who the user is. The free plan allows 100,000 pictures a day (2026-12-24). Checked with the real Worker on 2026-12-24: a site that shows the visitor's address saw another one than the user's.
- Only `http` and `https` links open, in the system browser. A dialog shows where a link leads first. Only in plain text, a link opens at once if it begins with the site it leads to: in HTML, styles can make a link look like any other. Rust checks the address again.
- Checked in the real program with a hostile made-up message: no script ran and nothing was requested from the test server.

Measured on 2026-12-24 (Windows 11, release build):
- `mochi.exe`: 12.2 MB.
- Memory with one real account and 50 messages listed: about 210 MB private, 390 MB working set, in 7 processes, nearly all of it WebView2. Tests with made-up mail used up to 370 MB private. The CPUI version had a working set of about 40 MB. The targets in section 8 are not met.
- Startup, once each: saved messages show after 0.7 s, and Gmail has answered after 3.5 s.
- Opening a message is not measured yet.

For other people to use it (`PRIVACY.md`, `TERMS.md`, `LICENSE` and `SECURITY.md` are there since 2026-12-24; the license is GPL-3.0-only since 2026-12-27, as the user chose; the name, logo and mascot are not for other products). The public copies are at https://mochi-desktop.vercel.app, from `website/`, which has a README of its own. It was in the public repository `Mifuyuu/Mochi-Website` until 2026-12-27; that one keeps the installers, as installed copies of Mochi look for updates there, so never delete it or make it private. The website, not the program, uses Vercel Web Analytics and Speed Insights, as the user chose on 2026-12-24. Keep the privacy policy true when something about data changes, in both places. Still missing:
- A signature for the installer that Windows knows. The one for updates does not count there.
- Google's review, for more than 100 people.
- Reports of security problems on GitHub, which need a public repository and “Private vulnerability reporting” turned on.

Known limitations:
- When the Worker fails, pictures are missing without a message.
- Not tested on macOS, or with a screen reader. On macOS the window buttons are also on the right, unlike other apps there.
- Not checked by hand: dragging the title bar, resizing by the edges, and Snap Layouts, which may not show over the maximize button.
- No colors, fonts, sizes or pictures in the text of a message that is written, and pasted text loses formatting that is made with styles. A reply quotes, and a forwarded message goes on, as plain text, with the addresses of its links, and its pictures as files. A message being written is not in Gmail's Drafts, and there is no Drafts folder. The user's own labels are not shown.
- Starring, marking as important, archiving, reporting spam, deleting, sending, and files in both directions are tested against a made-up Gmail only, not yet with a real account.
- Sent mail has only the address of the account as its sender, without a name, and no signature. Whether Gmail adds the name is not checked.
- With the keyboard alone, only all messages or none can be selected.
- Only new mail comes by itself. What changes elsewhere, such as mail read on a phone, shows after pressing Refresh.
- No new mail or notifications after Mochi was quit, and selecting an older notification then does nothing. Mail that came while it did not run shows in the list, but without a notification.
- On a Mac, starting with the computer is not there yet, and selecting Mochi in the Dock does not bring back its window; the icon in the menu bar does.
- On a Mac, notifications are written but not tried, and selecting one does nothing.
- Files cannot be dropped on the window, and one without a name, such as some invitations, is not listed. On a Mac, saved files are not marked as coming from the internet.
- HTML messages are always on white, also in the dark theme. Background pictures from the web are never shown.
- Not claimed to match Gmail: newsletters are only checked with made-up samples.
- Unread counts cover the loaded messages only; a plus means there may be more.
- While the Google project is in Testing, Google signs accounts out after 7 days, and only the test users listed there can sign in.
- If Gmail cannot be told that a message was read, it shows as unread again after a refresh.
- Not encrypted in the database: the ids, times, folders and marks (such as read or starred) of messages. `oauth-client.json` and `picture-proxy.json` are not either. A program that runs as the user can also get the key and the tokens. Tokens must stay in the system's credential store, never in the database.
- Against forged requests (CSRF): the only thing that takes requests is the sign-in, which waits on 127.0.0.1 and ignores answers without its random `state`; a stolen code is useless without the PKCE verifier. The Worker wants its key in a header, which no website can send for the user.
- Other software is called Mochi too, including a flashcard app for Windows and macOS, so check the name before release. The app was called MailBag until 2026-12-24; the repository folder still is.

Next: check a second real account and real newsletters, then the rest of Phase E.
