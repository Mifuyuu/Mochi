#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod credentials;
mod email;
mod gmail;
mod mail;
mod service;
mod storage;
mod web;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use gmail::Gmail;
use mail::{Account, AccountId, Body, Error, Folder, Message, MessageId, Page};
use service::Service;
use storage::Store;
use tauri::ipc::Response;
use tauri::webview::NewWindowResponse;
use tauri::window::Color;
use tauri::{State, Theme, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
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

/// The name of the setting for the theme chosen in the title bar.
const THEME: &str = "theme";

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
async fn body(app: Shared<'_>, account: AccountId, id: MessageId) -> Result<Body, Error> {
    blocking(app, move |_, service| service.body(account, &id)).await
}

#[tauri::command]
async fn mark_read(app: Shared<'_>, account: AccountId, id: MessageId) -> Result<(), Error> {
    blocking(app, move |_, service| service.mark_read(account, &id)).await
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

/// The page follows the theme of its window, as it would follow the system.
#[tauri::command]
async fn set_theme(app: Shared<'_>, window: WebviewWindow, dark: bool) -> Result<(), Error> {
    let (theme, name) = if dark {
        (Theme::Dark, "dark")
    } else {
        (Theme::Light, "light")
    };
    let failed = |e: tauri::Error| Error::Failed(e.to_string());
    window.set_theme(Some(theme)).map_err(failed)?;
    blocking(app, move |_, service| service.save_setting(THEME, name)).await
}

fn main() {
    let app = App {
        service: open_service(),
        web: Web::new(
            gmail::tls(),
            data_folder().unwrap_or_default().join("picture-proxy.json"),
        ),
        signing_in: Mutex::default(),
    };
    let theme = app.service.as_ref().ok().and_then(|service| {
        let theme = service.setting(THEME).ok()??;
        Some(if theme == "dark" {
            Theme::Dark
        } else {
            Theme::Light
        })
    });
    let mut context = tauri::generate_context!();
    // Tauri would give the window the 16 px icon, which the taskbar then enlarges. Without it,
    // Windows takes the size it needs from the program itself.
    context.set_default_window_icon(None);
    tauri::Builder::default()
        .manage(Arc::new(app))
        .invoke_handler(tauri::generate_handler![
            accounts,
            saved,
            page,
            body,
            mark_read,
            attachment,
            web_picture,
            sign_in,
            cancel_sign_in,
            remove,
            open_link,
            set_theme
        ])
        .setup(move |app| {
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Mochi")
                .inner_size(1100.0, 720.0)
                .min_inner_size(880.0, 520.0)
                .center()
                .decorations(false)
                .theme(theme)
                .additional_browser_args(BROWSER)
                .on_navigation(is_ours)
                .on_new_window(|_, _| NewWindowResponse::Deny);
            if theme == Some(Theme::Dark) {
                // Until the page is there. The same as in `index.css`.
                window = window.background_color(Color(23, 23, 23, 255));
            }
            window.build()?;
            Ok(())
        })
        .run(context)
        .expect("the window could not be opened");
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
    let folder = data_folder().ok_or("The folder for app data was not found.")?;
    let path = folder.join("mail.db");
    let store = std::fs::create_dir_all(&folder)
        .map_err(|e| e.to_string())
        .and_then(|()| Store::open(&path))
        .map_err(|e| format!("{} could not be opened: {e}", path.display()))?;
    let gmail = Gmail::new(folder.join("oauth-client.json"));
    Ok(Service::new(gmail, store))
}

fn data_folder() -> Option<PathBuf> {
    let parent = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)?
    } else {
        std::env::home_dir()?.join("Library/Application Support")
    };
    // Not "Mochi", which other apps of that name may use.
    Some(parent.join("Mochi Mail"))
}

#[cfg(test)]
mod tests {
    use super::*;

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
