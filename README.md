<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.webp">
  <img src="assets/readme/hero-light.webp" alt="Mochi with an inbox and an open newsletter, under the name and its egg-colored mascot">
</picture>

Mochi shows the mail of all your Gmail accounts in one window, without a browser tab. It is made with Tauri, Rust and React, and runs on Windows 11. A Mac version is planned but not tried yet.

> Mochi is an early version, still in a trial. [Ask to join](https://mochi-desktop.vercel.app/#access), then get the [installer](https://github.com/Mifuyuu/Mochi-Website/releases/latest).

## What it does

- **Several accounts.** Each signs in through Google in your browser, so Mochi never sees a password.
- **Read, star, archive and delete.** The list changes at once, and what you move can be moved back with Undo.
- **The folders of Gmail.** Inbox, Starred, Important, Sent, Archive, Spam and Trash. Mark messages as important, report spam, and bring back what does not belong there.
- **Many at once.** Tick several messages, or press `Ctrl+A`, then mark them read, star, archive or delete them. Undo brings them all back. A right-click on a message offers the same.
- **Verified senders.** A blue badge and the logo of the sender show when a certificate proves that the owner of the domain owns the logo too.
- **Keys.** `Del` deletes, `E` archives, `S` stars, `I` marks as important, `J` reports spam, `U` marks read or unread, `R` replies, `F` forwards, `Ctrl+N` writes and `/` searches. They work with a Thai keyboard too.
- **Search.** It works like the search in Gmail, with the same words such as `from:` and `has:attachment`, and offers the most useful ones as you write. Spam and Trash are left out unless you ask for them with `in:spam` or `in:trash`.
- **New mail by itself.** Mochi looks every minute and notifies you for the accounts you choose. It goes on when you close the window: its icon near the clock opens it again, and quits it with a right-click. In Settings you can let it start with the computer.
- **Updates.** Mochi looks for a newer version once a day, and installs it while its window is closed or when you press the button. You can turn that off in Settings, and check by hand there. Only installers signed by the developer are accepted.
- **Files.** Save what you receive, and send up to 25 MB.
- **Light and dark.** It follows your system unless you choose one in Settings, and a wave of soft light brings the change.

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
- **Sign-ins are kept by the system**, in Windows Credential Manager. Mochi asks Google for access to Gmail, and to the name and picture of your account.
- **Messages cannot run anything.** They are cleaned, then shown in a frame without scripts or network access. Links show where they lead before they open.
- **False senders stand out.** The real address of a sender always shows in full. Mochi warns if the name contains another address, or if Gmail could not confirm the sender. It cannot find every trick, so stay careful.
- **Fewer trackers.** Pictures from the web stay hidden until you ask for them, or turn them on for all messages in Settings. A sender can then tell that you opened a message. Invisible pictures are never loaded. An optional [Cloudflare Worker](#hide-your-address-from-senders) hides your internet address from them.
- **What is saved here is encrypted.** Mochi keeps your accounts, senders, subjects, previews and the message you are writing on your computer, with the key in Windows Credential Manager. A harmful program that runs as you could still get everything. Encrypt your drive too, for example with BitLocker.

The whole of it is in the [privacy policy](PRIVACY.md).

## Build it

You need [Node.js](https://nodejs.org) 22.12 or newer, [Rust](https://rustup.rs) 1.89 or newer, and the [things Tauri needs](https://tauri.app/start/prerequisites/).

### 1. Get a Google client

The installers on [the releases page](https://github.com/Mifuyuu/Mochi-Website/releases) come with one. A Mochi that you build yourself needs its own:

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and enable the **Gmail API**.
2. Set up the OAuth consent screen for external users. Add the scopes `https://www.googleapis.com/auth/gmail.modify` and `https://www.googleapis.com/auth/userinfo.profile` (for the name and picture of the account), and your own address as a test user.
3. Create an OAuth client of the type **Desktop app** and download its JSON file.
4. Save it as `%LOCALAPPDATA%\Mochi Mail\oauth-client.json`. Create the folder if it is not there, and never put this file in the repository.

While the project is in Testing, Google signs you out after 7 days. Set it to **In production** to end that, then sign in once more. Without a review by Google, everyone first sees a warning, and at most 100 people can sign in.

### 2. Build and install

```sh
npm install
npx tauri build --bundles nsis
```

Run the installer in `src-tauri/target/release/bundle/nsis`. It needs no administrator, and puts Mochi in the Start menu. It is not signed, so Windows may warn about an unknown publisher on another computer. A newer one keeps your accounts and mail; the uninstaller asks whether to delete them.

### Release a version

For the developer: raise `version` in `package.json` and `src-tauri/Cargo.toml`, then run `npm run release -- --draft`. It signs the installer with the key in `~/.tauri/mochi.key` and puts it in a draft release of [Mochi-Website](https://github.com/Mifuyuu/Mochi-Website/releases). Publishing that draft offers the update to everyone. To build a Mochi of your own that does not take these updates, remove `plugins.updater.endpoints` in `tauri.conf.json`.

### Hide your address from senders

With a free Cloudflare account, `npm run worker` sets up a small Worker of your own that fetches pictures for you. Cloudflare can then see which pictures you load, and senders see the name of your `workers.dev` address.

## Work on it

| Command | What it does |
| --- | --- |
| `npx tauri dev` | Runs Mochi and follows your changes |
| `npm run dev -- --mode mock` | Shows the interface in a browser with made-up mail |
| `npm run demo` | Puts the interface, with the made-up mail of `src/demo.ts`, into the website, in `website/` |
| `npm test` | Tests the interface and the Worker |
| `cargo test` in `src-tauri` | Tests everything behind it, against a made-up Google |

[PLAN.md](PLAN.md) explains how the parts fit together, how mail is kept safe, and what is known not to work.

## Not there yet

Signatures, and colors or pictures in the text you write.

---

[Terms of use](TERMS.md) · [License](LICENSE) · [Report a security problem](SECURITY.md)

Copyright (c) 2026 Mifuyuu. Mochi is free software: you may use, change and share it under the [GNU General Public License, version 3](LICENSE). If you share a changed Mochi, share its source code under the same license. It comes without any warranty.

The license covers the code. It gives no right to the name Mochi, its logo or its mascot as the mark of another product, so give yours its own.

Mochi is not made or endorsed by Google. Gmail is a trademark of Google LLC.
