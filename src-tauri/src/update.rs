//! Newer versions of Mochi, from the public releases that `tauri.conf.json` names. The user chooses
//! when to install one. It has to be signed for its version with the key of the developer, so whoever
//! gets into the releases still cannot give users another program, or an old one again.

use std::time::Duration;

use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::autostart;
use crate::mail::Error;

async fn newest(app: &AppHandle) -> Result<Option<Update>, Error> {
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .installer_arg(autostart::SHOWN)
        .build()
        .map_err(failed)?;
    updater.check().await.map_err(failed)
}

fn failed(error: tauri_plugin_updater::Error) -> Error {
    Error::Failed(format!("Mochi could not be updated: {error}"))
}

/// The version that can be installed, if there is one after this.
#[tauri::command]
pub async fn newer(app: AppHandle) -> Result<Option<String>, Error> {
    Ok(newest(&app).await?.map(|update| update.version))
}

/// Ends Mochi, puts the newest version in its place and opens it.
#[tauri::command]
pub async fn update(app: AppHandle) -> Result<(), Error> {
    let Some(mut update) = newest(&app).await? else {
        return Err(Error::Failed("This is already the newest version.".into()));
    };
    update.timeout = Some(Duration::from_secs(600));
    // On Windows it ends Mochi itself.
    let installed = update.download_and_install(|_, _| {}, || {});
    installed.await.map_err(failed)?;
    app.restart()
}
