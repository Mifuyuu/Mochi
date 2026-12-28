<div align="center">

<img src="assets/icon.svg" width="88" alt="">

# Mochi

**A calm desktop app for Gmail.**<br>
All your accounts in one window, without a browser tab.

[![Latest version](https://img.shields.io/github/v/release/Mifuyuu/Mochi?label=version&color=e0a83e)](https://github.com/Mifuyuu/Mochi/releases/latest)
[![Windows 11](https://img.shields.io/badge/Windows-11-5a3820)](#install)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-5a3820)](LICENSE)

[Website](https://mochi-desktop.vercel.app) · [Install](#install) · [Features](#features) · [Privacy](#privacy) · [Build it](#build-it) · [Ask something](https://github.com/Mifuyuu/Mochi/issues)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.webp">
  <img src="assets/readme/hero-light.webp" alt="The Mochi window with an inbox and an open newsletter, and three mochi sitting on top of it">
</picture>

<sub>The mail in these pictures is made up. <a href="https://mochi-desktop.vercel.app">Try the window itself on the website</a>, on a computer.</sub>

</div>

## Install

1. **[Ask to join](https://mochi-desktop.vercel.app/#access).** Mochi is still in a trial, as Google lets at most 100 people sign in to an app that it has not reviewed.
2. **[Download the installer](https://github.com/Mifuyuu/Mochi/releases/latest)** and open it. It needs no administrator. Windows may say that it does not know the publisher: choose **More info**, then **Run anyway**.
3. **Add your account.** You sign in through Google in your browser, so Mochi never sees a password. Google first shows a warning, for the same reason as above.

After that, Mochi keeps itself up to date. It runs on Windows 11. A Mac version is planned but not tried yet.

## Features

<table>
<tr>
  <td width="50%" valign="top">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/search-dark.webp">
      <img src="assets/readme/search-light.webp" alt="The search with its words, such as from: and has:attachment">
    </picture>
    <p><b>Search like in Gmail</b><br>The same words work, such as <code>from:</code> and <code>has:attachment</code>. The most useful ones are offered as you write.</p>
  </td>
  <td width="50%" valign="top">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/write-dark.webp">
      <img src="assets/readme/write-light.webp" alt="A reply with bold text, a list and a file">
    </picture>
    <p><b>Write while you read</b><br>A message stays open in its own panel while you look at other mail. Close Mochi halfway, and your text is still there the next time.</p>
  </td>
</tr>
<tr>
  <td width="50%" valign="top">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/many-dark.webp">
      <img src="assets/readme/many-light.webp" alt="Four messages selected, with buttons to star, archive or delete them">
    </picture>
    <p><b>Many at once</b><br>Tick some, or press <kbd>Ctrl</kbd> <kbd>A</kbd>, and archive, star or delete them together. Undo brings them all back.</p>
  </td>
  <td width="50%" valign="top">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/verified-dark.webp">
      <img src="assets/readme/verified-light.webp" alt="A sender with a blue badge and its logo">
    </picture>
    <p><b>Know who wrote</b><br>A blue badge and a logo show when a certificate proves that the sender owns both the domain and the logo. Mochi warns about senders that Gmail could not confirm.</p>
  </td>
</tr>
<tr>
  <td width="50%" valign="top">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/themes-dark.webp">
      <img src="assets/readme/themes-light.webp" alt="The window, half in light and half in dark">
    </picture>
    <p><b>Light and dark</b><br>Follows your system, or what you choose in Settings. Messages follow too, and one press shows their original colors. A wave of soft light brings the change.</p>
  </td>
  <td width="50%" valign="top">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/nap-dark.webp">
      <img src="assets/readme/nap-light.webp" alt="Mochi asleep under the words: You are all caught up">
    </picture>
    <p><b>Meet Mochi</b><br>It watches your pointer, squeaks when you poke it, and takes a nap when you have read everything. You can hide it in Settings.</p>
  </td>
</tr>
</table>

And also:

- **Several accounts**, each with the folders of Gmail: Inbox, Starred, Important, Sent, Archive, Spam and Trash.
- **No waiting.** The list changes the moment you press, and what you move can be moved back with Undo.
- **New mail by itself.** Mochi looks every 10 seconds, also for what you read or moved on your phone, and notifies you for the accounts you choose, also while its window is closed. Its icon near the clock opens it again. It can start with the computer.
- **Your AI can help.** Let Claude or another app that speaks MCP [read and sort your mail](#let-an-ai-app-help), if you want.
- **Files.** Save what you receive, and send up to 25 MB.
- **Time to think again.** A message waits 5 seconds before it leaves, so you can take it back.
- **People, as you write.** Mochi offers those you wrote to lately, and those who wrote to you.
- **Text with style.** Bold, italic, underline, lists, quotes and links, and a signature for each account.
- **Updates** once a day, installed while the window is closed. Only installers signed by the developer are accepted, and you can turn this off.

### Keys

They work with a Thai keyboard too. A right-click on a message offers what sorts it.

| Read | | Sort | | Write | |
| --- | --- | --- | --- | --- | --- |
| Search | <kbd>/</kbd> | Archive | <kbd>E</kbd> | New message | <kbd>Ctrl</kbd> <kbd>N</kbd> |
| Read or unread | <kbd>U</kbd> | Delete | <kbd>Del</kbd> | Reply | <kbd>R</kbd> |
| Select all | <kbd>Ctrl</kbd> <kbd>A</kbd> | Star | <kbd>S</kbd> | Forward | <kbd>F</kbd> |
| Select none | <kbd>Esc</kbd> | Important | <kbd>I</kbd> | Link | <kbd>Ctrl</kbd> <kbd>K</kbd> |
| | | Report spam | <kbd>J</kbd> | | |

### Let an AI app help

Under “AI apps” in Settings, choose **Read**, **Sort** or **Send**. It is off until you do. Then press **New key**, name it after the app, and connect the app: for Claude Code, copy the command and run it in a terminal; for others, such as Claude Desktop or Cursor, copy the settings into their list of MCP servers. The app starts Mochi's program by itself, also while Mochi is closed.

What you copy has the key in it, and an app without a key gets nothing. Keep it to yourself. Mochi shows a key only once, and lists when each was last used. Delete one to cut off its app.

| | Read | Sort | Send |
| --- | :-: | :-: | :-: |
| Search and read messages, files that came with them, and the names of your labels | ✓ | ✓ | ✓ |
| Mark, star, archive and move messages, up to Spam and Trash | | ✓ | ✓ |
| Put your Gmail labels on messages, and make new ones | | ✓ | ✓ |
| Write messages and replies, which wait in Mochi at “Written for you” until you send them | | ✓ | ✓ |
| Send messages by itself, without asking you in Mochi | | | ✓ |

It cannot delete mail for good. It sees all your accounts, except those you hide: press the robot next to an account in Settings.

> [!WARNING]
> The app gets what it reads, and so does the company behind its AI. Anyone can write to you, and a message can try to give your AI orders, such as to pass on what is in your other mail. Take care with an AI that can also use the web or other tools on its own, and with **Send**: what is sent cannot be taken back.

### Not there yet

- Messages of one conversation shown together
- One inbox for all accounts
- Your own labels
- Colors or pictures in the text you write
- Sending later
- Whole messages without internet: only the lists are kept

## Privacy

- **Your mail stays between you and Google.** Mochi has no server of its own.
- **Sign-ins are kept by the system**, in Windows Credential Manager. Mochi asks Google for access to Gmail, and to the name and picture of your account.
- **Messages cannot run anything.** They are cleaned, then shown in a frame without scripts or network access. Links show where they lead before they open.
- **False senders stand out.** The real address of a sender always shows in full. Mochi warns if the name contains another address, or if Gmail could not confirm the sender. It cannot find every trick, so stay careful.
- **Fewer trackers.** Pictures from the web stay hidden until you ask for them, or turn them on for all messages in Settings. A sender can then tell that you opened a message. Invisible pictures are never loaded. An optional [Cloudflare Worker](#hide-your-address-from-senders) hides your internet address from them.
- **What is saved here is encrypted.** Mochi keeps your accounts, signatures, senders, subjects, previews and the message you are writing on your computer, with the key in Windows Credential Manager. A harmful program that runs as you could still get everything. Encrypt your drive too, for example with BitLocker.

The whole of it is in the [privacy policy](PRIVACY.md).

## Build it

You need [Node.js](https://nodejs.org) 22.12 or newer, [Rust](https://rustup.rs) 1.89 or newer, and the [things Tauri needs](https://tauri.app/start/prerequisites/). Mochi is made with Tauri, Rust and React.

### 1. Get a Google client

The installers on [the releases page](https://github.com/Mifuyuu/Mochi/releases) come with one. A Mochi that you build yourself needs its own:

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

<details>
<summary><b>Release a version</b>, for the developer</summary>
<br>

Raise `version` in `package.json` and `src-tauri/Cargo.toml`, then run `npm run release -- --draft`. It signs the installer with the key in `~/.tauri/mochi.key` and puts it in a [draft release](https://github.com/Mifuyuu/Mochi/releases). Publishing that draft offers the update to everyone. To build a Mochi of your own that does not take these updates, remove `plugins.updater.endpoints` in `tauri.conf.json`.

</details>

Found a bug, or have an idea? [Open an issue](https://github.com/Mifuyuu/Mochi/issues), without anything private in it. For a security problem, [write in private](SECURITY.md).

## License

Copyright (c) 2026 Mifuyuu. Mochi is free software: you may use, change and share it under the [GNU General Public License, version 3](LICENSE). If you share a changed Mochi, share its source code under the same license. It comes without any warranty.

The license covers the code. It gives no right to the name Mochi, its logo or its mascot as the mark of another product, so give yours its own.

Mochi is not made or endorsed by Google. Gmail is a trademark of Google LLC.

[License](LICENSE) · [Privacy policy](PRIVACY.md) · [Terms of use](TERMS.md) · [Security](SECURITY.md)
