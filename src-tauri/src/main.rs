#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod autostart;
mod brand;
mod credentials;
mod draft;
mod email;
mod files;
mod gmail;
mod mail;
mod mcp;
mod notify;
mod service;
mod storage;
mod update;
mod vault;
mod watch;
mod web;

use std::collections::HashSet;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use brand::Brand;
use gmail::Gmail;
use mail::{Account, AccountId, Body, Change, Draft, Error, Folder, Key, Message, MessageId, Page};
use serde::Serialize;
use service::Service;
use storage::Store;
use tauri::image::Image;
use tauri::ipc::Response;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{NewWindowResponse, Webview};
use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, Manager, State, Theme, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, include_image,
};
use update::UPDATES;
use vault::Vault;
use watch::{News, Watch};
use web::Web;

/// For WebView2. The first is what Tauri sets by default. The second is because graphics cards draw
/// shapes with jagged edges, which shows on screens at 100 %.
const BROWSER: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --disable-gpu-rasterization";

struct App {
    /// Or why it could not start, which every command then answers.
    service: Result<Service, String>,
    web: Web,
    /// Turning it on cancels the sign-in that waits for the browser.
    signing_in: Mutex<Arc<AtomicBool>>,
}

type Shared<'a> = State<'a, Arc<App>>;

/// The name of the setting for the theme: “dark”, “light” or, as without it, “system”.
const THEME: &str = "theme";

/// The name of the setting for notifications of all accounts. Each account has one of its own.
const NOTIFICATIONS: &str = "notifications";

/// The name of the setting that shows pictures from the web in every message.
const PICTURES: &str = "pictures";

/// The name of the icon near the clock.
const TRAY: &str = "tray";

/// Given by the uninstaller if the user wants everything deleted. It then signs out of all accounts
/// and ends.
const FORGET: &str = "--forget";

/// How often to look for new mail. A look costs 2 of the 6,000 units a user has per minute.
/// shortcut: Gmail tells at once only a server, or programs that may also delete mail for good.
const LOOK: Duration = Duration::from_secs(10);

/// Runs `work` on a thread where it may block.
async fn blocking<T: Send + 'static>(
    app: Shared<'_>,
    work: impl FnOnce(&App, &Service) -> Result<T, Error> + Send + 'static,
) -> Result<T, Error> {
    let app = app.inner().clone();
    let work = tauri::async_runtime::spawn_blocking(move || match &app.service {
        Ok(service) => work(&app, service),
        Err(error) => Err(Error::Failed(error.clone())),
    });
    let stopped = |_| Error::Failed("Something went wrong inside Mochi.".into());
    work.await.map_err(stopped)?
}

#[tauri::command]
async fn accounts(app: Shared<'_>) -> Result<Vec<Account>, Error> {
    blocking(app, |_, service| service.accounts()).await
}

/// The messages seen last time, to show until `page` answers.
#[tauri::command]
async fn saved(app: Shared<'_>, account: AccountId, folder: Folder) -> Result<Vec<Message>, Error> {
    blocking(app, move |_, service| service.saved(account, folder)).await
}

/// The newest messages, or those after the page that calls them `next`.
#[tauri::command]
async fn page(
    app: Shared<'_>,
    account: AccountId,
    folder: Folder,
    next: Option<String>,
) -> Result<Page, Error> {
    blocking(app, move |_, service| match next {
        None => service.refresh(account, folder),
        next => service.page(account, folder, next.as_deref()),
    })
    .await
}

#[tauri::command]
async fn search(
    app: Shared<'_>,
    account: AccountId,
    query: String,
    next: Option<String>,
) -> Result<Page, Error> {
    blocking(app, move |_, service| {
        service.search(account, &query, next.as_deref())
    })
    .await
}

#[tauri::command]
async fn body(app: Shared<'_>, account: AccountId, id: MessageId) -> Result<Body, Error> {
    blocking(app, move |_, service| service.body(account, &id)).await
}

#[tauri::command]
async fn change(
    app: Shared<'_>,
    account: AccountId,
    ids: Vec<MessageId>,
    change: Change,
) -> Result<(), Error> {
    blocking(app, move |_, service| service.change(account, &ids, change)).await
}

#[tauri::command]
async fn send(app: Shared<'_>, account: AccountId, draft: Draft) -> Result<(), Error> {
    blocking(app, move |_, service| service.send(account, draft)).await
}

/// The message being written, as the window left it.
#[tauri::command]
async fn draft(app: Shared<'_>) -> Result<Option<String>, Error> {
    blocking(app, |_, service| service.draft()).await
}

#[tauri::command]
async fn save_draft(app: Shared<'_>, draft: Option<String>) -> Result<(), Error> {
    blocking(app, move |_, service| service.save_draft(draft.as_deref())).await
}

fn downloads(window: &AppHandle) -> Result<PathBuf, Error> {
    let failed = |e| Error::Failed(format!("Could not find the Downloads folder: {e}"));
    window.path().download_dir().map_err(failed)
}

/// Returns the name the file got in the Downloads folder.
#[tauri::command]
async fn save_file(
    window: AppHandle,
    app: Shared<'_>,
    account: AccountId,
    id: MessageId,
    part: String,
) -> Result<String, Error> {
    blocking(app, move |_, service| {
        let folder = downloads(&window)?;
        let (name, content) = service.file(account, &id, &part)?;
        Ok(files::save(&folder, &name, &content)?)
    })
    .await
}

#[tauri::command]
async fn show_file(window: AppHandle, app: Shared<'_>, name: String) -> Result<(), Error> {
    blocking(app, move |_, _| {
        Ok(files::show(&downloads(&window)?, &name)?)
    })
    .await
}

#[tauri::command]
async fn attachment(
    app: Shared<'_>,
    account: AccountId,
    id: MessageId,
    part: String,
) -> Result<Response, Error> {
    let file = blocking(app, move |_, service| {
        service.attachment(account, &id, &part)
    });
    Ok(Response::new(file.await?))
}

/// The verified logo of a domain that messages came from, if it has one.
#[tauri::command]
async fn brand(app: Shared<'_>, domain: String) -> Result<Option<Brand>, Error> {
    blocking(app, move |app, _| {
        brand::find(&domain, &app.web).map_err(Error::Failed)
    })
    .await
}

/// A picture on the web, for the message that is open. Its sender can tell that it was opened.
#[tauri::command]
async fn web_picture(app: Shared<'_>, address: String) -> Result<Response, Error> {
    let file = blocking(app, move |app, _| {
        let failed = |e| Error::Failed(format!("Could not load a picture: {e}"));
        let address = email::web_address(&address).ok_or(Error::NoMessage)?;
        app.web.get(&address).map_err(failed)
    });
    Ok(Response::new(file.await?))
}

/// Opens Google's page in the browser. `email` is the account to sign in again, if any.
#[tauri::command]
async fn sign_in(app: Shared<'_>, email: Option<String>) -> Result<AccountId, Error> {
    let cancelled = Arc::new(AtomicBool::new(false));
    let before = std::mem::replace(&mut *app.signing_in.lock().unwrap(), cancelled.clone());
    before.store(true, Ordering::Relaxed);
    blocking(app, move |_, service| {
        service.sign_in(email.as_deref(), &cancelled)
    })
    .await
}

#[tauri::command]
fn cancel_sign_in(app: Shared<'_>) {
    app.signing_in
        .lock()
        .unwrap()
        .store(true, Ordering::Relaxed);
}

#[tauri::command]
async fn remove(app: Shared<'_>, account: AccountId) -> Result<(), Error> {
    blocking(app, move |_, service| service.remove(account)).await
}

#[tauri::command]
async fn open_link(app: Shared<'_>, address: String) -> Result<(), Error> {
    blocking(app, move |_, _| {
        let refused = || Error::Failed("Only web links can be opened.".into());
        let address = email::web_address(&address).ok_or_else(refused)?;
        auth::open_browser(&address).map_err(Error::Failed)
    })
    .await
}

#[tauri::command]
async fn notifications(app: Shared<'_>) -> Result<bool, Error> {
    blocking(app, |_, service| notifications_on(service)).await
}

fn notifications_on(service: &Service) -> Result<bool, Error> {
    Ok(service.setting(NOTIFICATIONS)?.as_deref() != Some("off"))
}

#[tauri::command]
async fn set_notifications(app: Shared<'_>, on: bool) -> Result<(), Error> {
    let value = if on { "on" } else { "off" };
    blocking(app, move |_, service| {
        service.save_setting(NOTIFICATIONS, value)
    })
    .await
}

/// Off until chosen, as senders can tell that their pictures were loaded.
#[tauri::command]
async fn pictures(app: Shared<'_>) -> Result<bool, Error> {
    blocking(app, |_, service| {
        Ok(service.setting(PICTURES)?.as_deref() == Some("on"))
    })
    .await
}

#[tauri::command]
async fn set_pictures(app: Shared<'_>, on: bool) -> Result<(), Error> {
    let value = if on { "on" } else { "off" };
    blocking(app, move |_, service| service.save_setting(PICTURES, value)).await
}

/// Whether Mochi looks for newer versions and installs them by itself.
#[tauri::command]
async fn updates(app: Shared<'_>) -> Result<bool, Error> {
    blocking(app, |_, service| {
        Ok(service.setting(UPDATES)?.as_deref() != Some("off"))
    })
    .await
}

#[tauri::command]
async fn set_updates(app: Shared<'_>, on: bool) -> Result<(), Error> {
    let value = if on { "on" } else { "off" };
    blocking(app, move |_, service| service.save_setting(UPDATES, value)).await
}

#[tauri::command]
async fn set_account_notify(
    app: Shared<'_>,
    account: AccountId,
    notify: bool,
) -> Result<(), Error> {
    blocking(app, move |_, service| service.set_notify(account, notify)).await
}

#[tauri::command]
async fn set_account_ai(app: Shared<'_>, account: AccountId, ai: bool) -> Result<(), Error> {
    blocking(app, move |_, service| service.set_ai(account, ai)).await
}

#[tauri::command]
async fn set_signature(
    app: Shared<'_>,
    account: AccountId,
    signature: String,
) -> Result<(), Error> {
    blocking(app, move |_, service| {
        service.set_signature(account, &signature)
    })
    .await
}

/// Whether AI apps may read mail, the keys they have, and the program they start for it.
#[derive(Serialize)]
struct Ai {
    on: bool,
    keys: Vec<Key>,
    program: PathBuf,
}

#[tauri::command]
async fn ai(app: Shared<'_>) -> Result<Ai, Error> {
    blocking(app, |_, service| {
        let failed = |e| Error::Failed(format!("Mochi did not find its own program: {e}"));
        Ok(Ai {
            on: mcp::allowed(service)?,
            keys: service.keys()?,
            program: std::env::current_exe().map_err(failed)?,
        })
    })
    .await
}

#[tauri::command]
async fn set_ai(app: Shared<'_>, on: bool) -> Result<(), Error> {
    blocking(app, move |_, service| mcp::allow(service, on)).await
}

/// Returns the key, which cannot be seen again.
#[tauri::command]
async fn make_ai_key(app: Shared<'_>, name: String) -> Result<String, Error> {
    blocking(app, move |_, service| mcp::make_key(service, &name)).await
}

#[tauri::command]
async fn delete_ai_key(app: Shared<'_>, id: u32) -> Result<(), Error> {
    blocking(app, move |_, service| service.remove_key(id)).await
}

#[tauri::command]
async fn autostart(app: Shared<'_>) -> Result<bool, Error> {
    blocking(app, |_, _| autostart::is_on().map_err(Error::Failed)).await
}

#[tauri::command]
async fn set_autostart(app: Shared<'_>, on: bool) -> Result<(), Error> {
    blocking(app, move |_, _| autostart::set(on).map_err(Error::Failed)).await
}

/// None is that of the system.
fn theme_called(name: &str) -> Option<Theme> {
    match name {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None,
    }
}

#[tauri::command]
async fn theme(app: Shared<'_>) -> Result<String, Error> {
    let saved = blocking(app, |_, service| service.setting(THEME)).await?;
    Ok(saved.unwrap_or_else(|| "system".into()))
}

/// The page follows the theme of its window, as it would follow the system.
#[tauri::command]
async fn set_theme(app: Shared<'_>, window: WebviewWindow, theme: String) -> Result<(), Error> {
    let failed = |e: tauri::Error| Error::Failed(e.to_string());
    window.set_theme(theme_called(&theme)).map_err(failed)?;
    blocking(app, move |_, service| service.save_setting(THEME, &theme)).await
}

fn main() {
    let service = open_service();
    if std::env::args().any(|arg| arg == FORGET) {
        if let Ok(service) = &service {
            for account in service.accounts().unwrap_or_default() {
                let _ = service.remove(account.id);
            }
        }
        let _ = credentials::delete(vault::KEY);
        return;
    }
    if std::env::args().any(|arg| arg == mcp::START) {
        let guest = mcp::Guest {
            service: &service,
            key: std::env::var(mcp::KEY).unwrap_or_default(),
        };
        return mcp::serve(&guest, std::io::stdin().lock(), std::io::stdout().lock());
    }
    let app = App {
        service,
        web: Web::new(
            gmail::tls(),
            data_folder().unwrap_or_default().join("picture-proxy.json"),
        ),
        signing_in: Mutex::default(),
    };
    let chosen = app
        .service
        .as_ref()
        .ok()
        .and_then(|service| theme_called(&service.setting(THEME).ok()??));
    let mut context = tauri::generate_context!();
    // Tauri would give the window the 16 px icon, which the taskbar then enlarges. Without it,
    // Windows takes the size it needs from the program itself.
    context.set_default_window_icon(None);
    tauri::Builder::default()
        // First, so that a second Mochi ends before it does anything.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::new(app))
        .invoke_handler(tauri::generate_handler![
            accounts,
            saved,
            page,
            search,
            body,
            change,
            send,
            draft,
            save_draft,
            save_file,
            show_file,
            attachment,
            web_picture,
            brand,
            sign_in,
            cancel_sign_in,
            remove,
            open_link,
            notifications,
            set_notifications,
            pictures,
            set_pictures,
            updates,
            set_updates,
            set_account_notify,
            set_signature,
            ai,
            set_ai,
            make_ai_key,
            delete_ai_key,
            set_account_ai,
            autostart,
            set_autostart,
            theme,
            set_theme,
            update::newer,
            update::update
        ])
        .on_window_event(|window, event| {
            // Without its icon there would be no way back to it, so then it ends.
            if let WindowEvent::CloseRequested { api, .. } = event
                && window.app_handle().tray_by_id(TRAY).is_some()
            {
                api.prevent_close();
                hide_window(window.app_handle());
            }
        })
        .setup(move |app| {
            if let Err(error) = autostart::rename() {
                eprintln!("starting with the computer keeps its old name: {error}");
            }
            let works = app.state::<Arc<App>>().service.is_ok();
            let stays = works
                && add_tray(app.handle())
                    .inspect_err(|e| eprintln!("no icon near the clock: {e}"))
                    .is_ok();
            let how =
                std::env::args().rfind(|arg| arg == autostart::QUIET || arg == autostart::SHOWN);
            let quiet = stays && how.is_some_and(|how| how == autostart::QUIET);
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Mochi")
                .inner_size(1100.0, 720.0)
                .min_inner_size(880.0, 520.0)
                .center()
                .decorations(false)
                .visible(!quiet)
                .theme(chosen)
                .additional_browser_args(BROWSER)
                // It would save what is typed, readable for other programs.
                .general_autofill_enabled(false)
                .on_navigation(is_ours)
                .on_new_window(|_, _| NewWindowResponse::Deny);
            if chosen == Some(Theme::Dark) {
                // Until the page is there. The same as in `index.css`.
                window = window.background_color(Color(23, 23, 23, 255));
            }
            window.build()?;
            if quiet {
                hide_window(app.handle());
            }
            let (mail, updates) = (app.handle().clone(), app.handle().clone());
            std::thread::spawn(move || watch(&mail));
            std::thread::spawn(move || update::keep_current(&updates));
            Ok(())
        })
        .run(context)
        .expect("the window could not be opened");
}

/// For the window to bring its lists up to date.
#[derive(Clone, Serialize)]
struct MailNews<'a> {
    account: AccountId,
    #[serde(flatten)]
    news: &'a News,
}

/// What a selected notification is about.
#[derive(Clone, Serialize)]
struct OpenMail {
    account: AccountId,
    message: Option<Message>,
}

/// Looks for new mail for as long as Mochi runs.
fn watch(app: &AppHandle) {
    let state = app.state::<Arc<App>>().inner().clone();
    let Ok(service) = &state.service else { return };
    if let Some(Err(error)) = data_folder().map(|folder| notify::register(&folder)) {
        eprintln!("notifications may not show: {error}");
    }
    let mut watch = Watch::default();
    let mut signed_out = HashSet::new();
    loop {
        let accounts = service.accounts().unwrap_or_default();
        let several = accounts.len() > 1;
        for account in accounts {
            let notices = match watch.look(service, account.id) {
                Ok(news) => {
                    signed_out.remove(&account.id);
                    if news.messages.is_empty() && news.changes.is_empty() && !news.lost {
                        continue;
                    }
                    let account = account.id;
                    let _ = app.emit(
                        "news",
                        MailNews {
                            account,
                            news: &news,
                        },
                    );
                    let unread = news.messages.into_iter().filter(|message| message.unread);
                    watch::notices(unread.collect())
                }
                // Told once, as no mail comes until the user signs in again.
                Err(Error::SignedOut) if signed_out.insert(account.id) => {
                    let title = format!("Sign in to {} again", account.email);
                    vec![(title, Error::SignedOut.to_string(), None)]
                }
                // The next look may work.
                Err(_) => continue,
            };
            if !account.notify || !notifications_on(service).unwrap_or(true) {
                continue;
            }
            for (title, text, message) in notices {
                let email = if several { &*account.email } else { "" };
                let (app, account) = (app.clone(), account.id);
                let open = move || {
                    let message = message.clone();
                    show_window(&app);
                    let _ = app.emit("open-mail", OpenMail { account, message });
                };
                if let Err(error) = notify::show([&title, &text, email], open) {
                    eprintln!("could not show a notification: {error}");
                }
            }
        }
        std::thread::sleep(LOOK);
    }
}

/// The icon near the clock, for as long as Mochi runs without its window.
fn add_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Mochi", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Mochi", true, None::<&str>)?;
    let scale = app.primary_monitor()?.map_or(1.0, |m| m.scale_factor());
    TrayIconBuilder::with_id(TRAY)
        .icon(tray_icon(scale))
        .tooltip("Mochi")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => app.exit(0),
            _ => show_window(app),
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// Drawn for its size, as Windows leaves jagged edges when it makes one smaller.
fn tray_icon(scale: f64) -> Image<'static> {
    match 16.0 * scale {
        ..=16.0 => include_image!("icons/tray/16.png"),
        ..=20.0 => include_image!("icons/tray/20.png"),
        ..=24.0 => include_image!("icons/tray/24.png"),
        _ => include_image!("icons/tray/32.png"),
    }
}

fn hide_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
        // Or the page goes on drawing what nobody sees.
        let page: &Webview = window.as_ref();
        let _ = page.hide();
    }
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let page: &Webview = window.as_ref();
        let _ = page.show();
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Nothing in a message may take the window elsewhere.
fn is_ours(address: &Url) -> bool {
    match address.scheme() {
        "tauri" | "about" => true,
        "http" | "https" => {
            let dev = cfg!(debug_assertions) && address.host_str() == Some("localhost");
            dev || address.host_str() == Some("tauri.localhost")
        }
        _ => false,
    }
}

fn open_service() -> Result<Service, String> {
    // AI apps start others at any time. Two at once could each make a key, or open the folder that the
    // other is moving. Held until the end of this function.
    let _alone = alone().map_err(|e| format!("Mochi could not wait for another Mochi: {e}"))?;
    let folder = data_folder().ok_or("The folder for app data was not found.")?;
    let path = folder.join("mail.db");
    let store = std::fs::create_dir_all(&folder)
        .map_err(|e| e.to_string())
        .and_then(|()| Store::open(&path, Vault::open()?))
        .map_err(|e| format!("{} could not be opened: {e}", path.display()))?;
    let gmail = Gmail::new(folder.join("oauth-client.json"));
    Ok(Service::new(gmail, store))
}

/// Waits until no other Mochi is opening what is saved. Dropping the file lets the next one go on.
fn alone() -> std::io::Result<File> {
    let folder = app_data().unwrap_or_default().join("Mochi");
    std::fs::create_dir_all(&folder)?;
    let file = File::create(folder.join("data.lock"))?;
    file.lock()?;
    Ok(file)
}

fn app_data() -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        Some(std::env::home_dir()?.join("Library/Application Support"))
    }
}

fn data_folder() -> Option<PathBuf> {
    let parent = app_data()?;
    // Not `Mochi` itself, where the installer puts the program.
    let new = parent.join("Mochi").join("data");
    Some(moved(parent.join("Mochi Mail"), new))
}

/// The new folder, with what was saved in the old one until 0.2.8. If something has a file in there
/// open, the old one stays in use until the next start.
fn moved(old: PathBuf, new: PathBuf) -> PathBuf {
    let has_mail = |folder: &Path| folder.join("mail.db").exists();
    if has_mail(&old) && !has_mail(&new) {
        let _ = std::fs::create_dir_all(new.parent().unwrap_or(&new));
        if std::fs::rename(&old, &new).is_err() {
            return old;
        }
    }
    new
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mail_from_an_earlier_version_moves_to_the_new_folder() {
        let parent = std::env::temp_dir().join(format!("mochi-move-{}", std::process::id()));
        let (old, new) = (parent.join("Mochi Mail"), parent.join("Mochi").join("data"));
        let folder = || moved(old.clone(), new.clone());
        assert_eq!(folder(), new);
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("mail.db"), "mail").unwrap();
        // Windows does not move a folder with an open file.
        #[cfg(windows)]
        {
            let open = std::fs::File::open(old.join("mail.db")).unwrap();
            assert_eq!(folder(), old);
            drop(open);
        }
        assert_eq!(folder(), new);
        assert!(!old.exists());
        // What is in the new one is never replaced.
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("mail.db"), "other").unwrap();
        assert_eq!(folder(), new);
        assert_eq!(std::fs::read(new.join("mail.db")).unwrap(), b"mail");
        std::fs::remove_dir_all(&parent).unwrap();
    }

    #[test]
    fn the_window_stays_with_the_app() {
        let ours = |address| is_ours(&Url::parse(address).unwrap());
        assert!(ours("http://tauri.localhost/") && ours("tauri://localhost/"));
        for address in [
            "https://example.com",
            "http://tauri.localhost.x.org",
            "file:///c:/",
        ] {
            assert!(!ours(address), "{address}");
        }
    }
}
