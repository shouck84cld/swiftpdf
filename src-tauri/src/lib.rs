use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_store::StoreExt;

const SETTINGS_FILE: &str = "settings.json";
const SAVE_FOLDER_KEY: &str = "save_folder";

#[derive(Serialize)]
struct DocxConvertResult {
    ok: bool,
    engine: String,
    pdf_base64: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
struct PickedFile {
    name: String,
    data_base64: String,
}

/// Open a native multi-file picker for PDFs, images, and Word documents
#[tauri::command]
async fn pick_input_files(app: AppHandle) -> Result<Vec<PickedFile>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter(
            "PDF, Images & Word",
            &["pdf", "png", "jpg", "jpeg", "webp", "docx"],
        )
        .pick_files(move |files| {
            let _ = tx.send(files);
        });

    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| format!("Dialog task failed: {}", e))?;

    let mut out = Vec::new();
    if let Some(files) = picked {
        for fp in files {
            if let Ok(path_buf) = fp.into_path() {
                if let Ok(bytes) = fs::read(&path_buf) {
                    let name = path_buf
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("document.pdf")
                        .to_string();
                    out.push(PickedFile {
                        name,
                        data_base64: BASE64.encode(bytes),
                    });
                }
            }
        }
    }
    Ok(out)
}

/// Resolve the default fallback output folder (Downloads/SwiftPDF)
fn default_save_folder(app: &AppHandle) -> PathBuf {
    if let Ok(dl) = app.path().download_dir() {
        return dl.join("SwiftPDF");
    }
    if let Ok(home) = app.path().home_dir() {
        return home.join("SwiftPDF");
    }
    PathBuf::from("SwiftPDF")
}

/// Read the persisted output folder from settings.json
#[tauri::command]
fn get_save_folder(app: AppHandle) -> Result<String, String> {
    if let Ok(store) = app.store(SETTINGS_FILE) {
        if let Some(val) = store.get(SAVE_FOLDER_KEY) {
            if let Some(path_str) = val.as_str() {
                if !path_str.trim().is_empty() {
                    return Ok(path_str.to_string());
                }
            }
        }
    }
    Ok(default_save_folder(&app).to_string_lossy().to_string())
}

/// Open a native OS folder picker and persist the chosen directory across restarts
#[tauri::command]
async fn pick_save_folder(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder);
    });

    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| format!("Folder dialog task failed: {}", e))?;

    if let Some(folder) = picked {
        let path_buf = folder
            .into_path()
            .map_err(|e| format!("Failed to resolve selected folder path: {}", e))?;
        let path_str = path_buf.to_string_lossy().to_string();

        let store = app
            .store(SETTINGS_FILE)
            .map_err(|e| format!("Failed to open settings store: {}", e))?;
        store.set(SAVE_FOLDER_KEY, serde_json::json!(path_str));
        store
            .save()
            .map_err(|e| format!("Failed to persist settings: {}", e))?;

        return Ok(Some(path_str));
    }
    Ok(None)
}

/// Write a PDF directly to the persisted save folder without any browser prompts
#[tauri::command]
fn save_pdf_to_folder(
    app: AppHandle,
    filename: String,
    pdf_base64: String,
) -> Result<String, String> {
    let folder_str = get_save_folder(app)?;
    let folder_path = PathBuf::from(&folder_str);
    fs::create_dir_all(&folder_path)
        .map_err(|e| format!("Could not create save folder '{}': {}", folder_str, e))?;

    // Prevent path traversal and enforce .pdf extension
    let safe_name = Path::new(&filename)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Document.pdf")
        .to_string();

    let final_name = if safe_name.to_lowercase().ends_with(".pdf") {
        safe_name
    } else {
        format!("{}.pdf", safe_name)
    };

    let bytes = BASE64
        .decode(pdf_base64.as_bytes())
        .map_err(|e| format!("Invalid PDF payload: {}", e))?;

    let target_path = folder_path.join(&final_name);
    fs::write(&target_path, bytes)
        .map_err(|e| format!("Failed to write '{}': {}", target_path.display(), e))?;

    Ok(target_path.to_string_lossy().to_string())
}

/// Locate LibreOffice executable if installed on Windows, macOS, or Linux
fn find_libreoffice() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let candidates = [
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    ];
    #[cfg(target_os = "macos")]
    let candidates = [
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        "/opt/homebrew/bin/soffice",
        "/usr/local/bin/soffice",
    ];
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let candidates = ["/usr/bin/soffice", "/usr/bin/libreoffice", "/snap/bin/libreoffice"];

    for c in candidates {
        let p = PathBuf::from(c);
        if p.exists() {
            return Some(p);
        }
    }

    // Check PATH as fallback
    if Command::new("soffice").arg("--version").output().is_ok() {
        return Some(PathBuf::from("soffice"));
    }
    None
}

/// Check if Microsoft Word is installed on Windows or macOS
fn has_microsoft_word() -> bool {
    #[cfg(target_os = "macos")]
    {
        return Path::new("/Applications/Microsoft Word.app").exists();
    }
    #[cfg(target_os = "windows")]
    {
        let candidates = [
            r"C:\Program Files\Microsoft Office\root\Office16\WINWORD.EXE",
            r"C:\Program Files (x86)\Microsoft Office\root\Office16\WINWORD.EXE",
            r"C:\Program Files\Microsoft Office\Office16\WINWORD.EXE",
        ];
        return candidates.iter().any(|p| Path::new(p).exists());
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        false
    }
}

/// Report which DOCX conversion engine is active on this machine
#[tauri::command]
fn detect_docx_engine() -> String {
    if find_libreoffice().is_some() {
        "LibreOffice (Native)".to_string()
    } else if has_microsoft_word() {
        "Microsoft Word (Native)".to_string()
    } else {
        "Built-in Engine".to_string()
    }
}

/// Convert a .docx file to PDF using LibreOffice or Microsoft Word if available.
/// Returns ok: false if neither is installed so the UI falls back to built-in Mammoth.
#[tauri::command]
async fn convert_docx_hybrid(file_name: String, docx_base64: String) -> DocxConvertResult {
    let raw_bytes = match BASE64.decode(docx_base64.as_bytes()) {
        Ok(b) => b,
        Err(e) => {
            return DocxConvertResult {
                ok: false,
                engine: "Built-in".into(),
                pdf_base64: None,
                error: Some(format!("Base64 decode failed: {}", e)),
            }
        }
    };

    let tmp_dir = match tempfile::tempdir() {
        Ok(d) => d,
        Err(e) => {
            return DocxConvertResult {
                ok: false,
                engine: "Built-in".into(),
                pdf_base64: None,
                error: Some(format!("Temp dir failed: {}", e)),
            }
        }
    };

    let stem = Path::new(&file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("document");
    let input_path = tmp_dir.path().join(format!("{}.docx", stem));
    let output_path = tmp_dir.path().join(format!("{}.pdf", stem));

    if let Err(e) = fs::write(&input_path, &raw_bytes) {
        return DocxConvertResult {
            ok: false,
            engine: "Built-in".into(),
            pdf_base64: None,
            error: Some(format!("Temp write failed: {}", e)),
        };
    }

    // Strategy 1: Headless LibreOffice (Fast, silent, cross-platform)
    if let Some(soffice) = find_libreoffice() {
        let status = Command::new(soffice)
            .arg("--headless")
            .arg("--convert-to")
            .arg("pdf")
            .arg("--outdir")
            .arg(tmp_dir.path())
            .arg(&input_path)
            .status();

        if let Ok(st) = status {
            if st.success() && output_path.exists() {
                if let Ok(pdf_bytes) = fs::read(&output_path) {
                    return DocxConvertResult {
                        ok: true,
                        engine: "LibreOffice".into(),
                        pdf_base64: Some(BASE64.encode(pdf_bytes)),
                        error: None,
                    };
                }
            }
        }
    }

    // Strategy 2: Microsoft Word Automation (Windows PowerShell COM / macOS AppleScript)
    #[cfg(target_os = "windows")]
    if has_microsoft_word() {
        let in_str = input_path.to_string_lossy().replace('\'', "''");
        let out_str = output_path.to_string_lossy().replace('\'', "''");
        let ps_script = format!(
            "$word = New-Object -ComObject Word.Application; \
             $word.Visible = $false; \
             try {{ \
               $doc = $word.Documents.Open('{in_str}', $false, $true); \
               $doc.ExportAsFixedFormat('{out_str}', 17); \
               $doc.Close($false); \
             }} finally {{ \
               $word.Quit(); \
             }}"
        );
        let status = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .status();

        if let Ok(st) = status {
            if st.success() && output_path.exists() {
                if let Ok(pdf_bytes) = fs::read(&output_path) {
                    return DocxConvertResult {
                        ok: true,
                        engine: "Microsoft Word".into(),
                        pdf_base64: Some(BASE64.encode(pdf_bytes)),
                        error: None,
                    };
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    if has_microsoft_word() {
        let in_str = input_path.to_string_lossy().replace('"', "\\\"");
        let out_str = output_path.to_string_lossy().replace('"', "\\\"");
        let apple_script = format!(
            "tell application \"Microsoft Word\"\n\
               open POSIX file \"{in_str}\"\n\
               set theDoc to active document\n\
               save as theDoc file name \"{out_str}\" file format format PDF\n\
               close theDoc saving no\n\
             end tell"
        );
        let status = Command::new("osascript")
            .args(["-e", &apple_script])
            .status();

        if let Ok(st) = status {
            if st.success() && output_path.exists() {
                if let Ok(pdf_bytes) = fs::read(&output_path) {
                    return DocxConvertResult {
                        ok: true,
                        engine: "Microsoft Word".into(),
                        pdf_base64: Some(BASE64.encode(pdf_bytes)),
                        error: None,
                    };
                }
            }
        }
    }

    // Strategy 3: Signal frontend to use its built-in JS converter
    DocxConvertResult {
        ok: false,
        engine: "Built-in".into(),
        pdf_base64: None,
        error: None,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            pick_input_files,
            get_save_folder,
            pick_save_folder,
            save_pdf_to_folder,
            detect_docx_engine,
            convert_docx_hybrid
        ])
        .run(tauri::generate_context!())
        .expect("error while running SwiftPDF");
}
