<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.webp">
  <img src="assets/readme/hero-light.webp" alt="Mochi with an inbox and an open newsletter, under the name and its egg-colored mascot">
</picture>

Mochi shows the mail of all your Gmail accounts in one window, without a browser tab. It is made with Tauri, Rust and React, and runs on Windows 11. A Mac version is planned but not tried yet.

> Mochi is an early version. There is no installer: you build it yourself, with your own Google project.

## What it does

- **Several accounts.** Each signs in through Google in your browser, so Mochi never sees a password.
- **Read, star, archive and delete.** The list changes at once, and archiving and deleting can be undone.
- **Many at once.** Tick several messages, or press `Ctrl+A`, then mark them read, star, archive or delete them. Undo brings them all back.
- **Keys.** `Del` deletes, `E` archives, `S` stars, `U` marks read or unread, `R` replies, `F` forwards, `Ctrl+N` writes and `/` searches. They work with a Thai keyboard too.
- **Search.** It works like the search in Gmail, with the same words such as `from:` and `has:attachment`.
- **New mail by itself.** Mochi looks every minute and notifies you for the accounts you choose. It goes on when you close the window: its icon near the clock opens it again, and quits it with a right-click. In Settings you can let it start with the computer.
- **Files.** Save what you receive, and send up to 25 MB.
- **Light and dark.** It follows your system until you choose.

### Write while you read

New messages, replies and forwarded mail open in a panel that stays while you look at other mail. Write with bold, italic, underline, lists, quotes and links. If you close Mochi halfway, your text is still there the next time.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/write-dark.webp">
  <img src="assets/readme/write-light.webp" alt="A reply with an attached file, written next to the inbox">
</picture>

### Meet Mochi

Mochi watches your pointer, squeaks when you poke it, and takes a nap when you have read everything. If you prefer to work alone, you can hide it in Settings.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/nap-dark.webp">
        <img src="assets/readme/nap-light.webp" alt="Mochi asleep next to an inbox where everything is read">
      </picture>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/settings-dark.webp">
        <img src="assets/readme/settings-light.webp" alt="Settings for notifications and accounts">
      </picture>
    </td>
  </tr>
</table>

The mail in these pictures is made up.

## Privacy

- **Your mail stays between you and Google.** Mochi has no server of its own.
- **Sign-ins are kept by the system**, in Windows Credential Manager. Mochi asks Google for one permission, `gmail.modify`.
- **Messages cannot run anything.** They are cleaned, then shown in a frame without scripts or network access. Links show where they lead before they open.
- **Fewer trackers.** Invisible pictures are not loaded. Other pictures are, so a sender can still tell that you opened a message. An optional [Cloudflare Worker](#hide-your-address-from-senders) hides your internet address from them.
- **What is saved here is not encrypted.** Mochi keeps senders, subjects, previews and the message you are writing on your computer, where anyone with access to your files can read them.

## Build it

You need [Node.js](https://nodejs.org) 22.12 or newer, [Rust](https://rustup.rs) 1.89 or newer, and the [things Tauri needs](https://tauri.app/start/prerequisites/).

### 1. Get a Google client

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and enable the **Gmail API**.
2. Set up the OAuth consent screen for external users. Add the scope `https://www.googleapis.com/auth/gmail.modify`, and your own address as a test user.
3. Create an OAuth client of the type **Desktop app** and download its JSON file.
4. Save it as `%LOCALAPPDATA%\Mochi Mail\oauth-client.json`. Create the folder if it is not there, and never put this file in the repository.

While the project is in Testing, Google signs you out after 7 days.

### 2. Build and start

```sh
npm install
npx tauri build --no-bundle
```

The program is `src-tauri/target/release/mochi.exe`.

### Hide your address from senders

With a free Cloudflare account, `npm run worker` sets up a small Worker of your own that fetches pictures for you. Cloudflare can then see which pictures you load, and senders see the name of your `workers.dev` address.

## Work on it

| Command | What it does |
| --- | --- |
| `npx tauri dev` | Runs Mochi and follows your changes |
| `npm run dev -- --mode mock` | Shows the interface in a browser with made-up mail |
| `npm test` | Tests the interface and the Worker |
| `cargo test` in `src-tauri` | Tests everything behind it, against a made-up Google |

[PLAN.md](PLAN.md) explains how the parts fit together, how mail is kept safe, and what is known not to work.

## Not there yet

Signatures, an installer, and colors or pictures in the text you write.

---

Mochi is not made or endorsed by Google. Gmail is a trademark of Google LLC.
