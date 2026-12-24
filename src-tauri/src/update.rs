//! Newer versions of Mochi, from the public releases that `tauri.conf.json` names. The user installs one
//! with a button, or lets Mochi do it. It has to be signed for its version with the key of the
//! developer, so whoever gets into the releases still cannot give users another program, or an old one
//! again.

use std::sync::Arc;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Error as Problem, Update, UpdaterExt};

use crate::mail::Error;
use crate::{App, autostart};

/// The name of the setting that lets Mochi look for newer versions and install them by itself.
pub const UPDATES: &str = "updates";

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const HOUR: Duration = Duration::from_secs(60 * 60);

/// `then` is what the next version is started with: [`autostart::SHOWN`] or [`autostart::QUIET`].
async fn newest(app: &AppHandle, then: &str) -> Result<Option<Update>, Error> {
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .installer_arg(then)
        .build()
        .map_err(failed)?;
    let mut update = updater.check().await.map_err(|error| match error {
        Problem::ReleaseNotFound => Error::Failed("No published version was found.".into()),
        error => Error::Failed(format!("Mochi could not look for a new version: {error}")),
    })?;
    if let Some(update) = &mut update {
        update.timeout = Some(Duration::from_secs(600));
    }
    Ok(update)
}

fn failed(error: Problem) -> Error {
    Error::Failed(format!("Mochi could not be updated: {error}"))
}

/// The version that can be installed, if there is one after this.
#[tauri::command]
pub async fn newer(app: AppHandle) -> Result<Option<String>, Error> {
    let update = newest(&app, autostart::SHOWN).await?;
    Ok(update.map(|update| update.version))
}

/// Ends Mochi, puts the newest version in its place and opens it.
#[tauri::command]
pub async fn update(app: AppHandle) -> Result<(), Error> {
    let Some(update) = newest(&app, autostart::SHOWN).await? else {
        return Err(Error::Failed("This is already the newest version.".into()));
    };
    let installer = update.download(|_, _| {}, || {}).await.map_err(failed)?;
    // On Windows it ends Mochi itself.
    update.install(installer).map_err(failed)?;
    app.restart()
}

/// Installs newer versions for as long as Mochi runs, whenever nobody would notice.
pub fn keep_current(app: &AppHandle) {
    let mut next = Instant::now();
    loop {
        std::thread::sleep(Duration::from_secs(60));
        if Instant::now() < next || !is_free(app) {
            continue;
        }
        let done = tauri::async_runtime::block_on(install_unseen(app));
        // Such as without a connection.
        next = Instant::now() + if done.is_ok() { DAY } else { HOUR };
    }
}

async fn install_unseen(app: &AppHandle) -> Result<(), Error> {
    let Some(update) = newest(app, autostart::QUIET).await? else {
        return Ok(());
    };
    let installer = update.download(|_, _| {}, || {}).await.map_err(failed)?;
    // The user may have come back meanwhile. The button is there for them.
    if is_free(app) {
        update.install(installer).map_err(failed)?;
        app.restart();
    }
    Ok(())
}

/// Whether the user wants updates, closed the window and is not writing a message.
fn is_free(app: &AppHandle) -> bool {
    let state = app.state::<Arc<App>>();
    let Ok(service) = &state.service else {
        return false;
    };
    let wanted = service
        .setting(UPDATES)
        .is_ok_and(|value| value.as_deref() != Some("off"));
    let window = app.get_webview_window("main");
    let closed = window.is_some_and(|window| window.is_visible().is_ok_and(|visible| !visible));
    wanted && closed && service.draft().is_ok_and(|draft| draft.is_none())
}
