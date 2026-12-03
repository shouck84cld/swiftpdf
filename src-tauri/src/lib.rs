use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_store::StoreExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const SETTINGS_FILE: &str = "settings.json";
const SAVE_FOLDER_KEY: &str = "saveFolder";

#[derive(Serialize)]
struct DocxConvertResult {
    ok: bool,
    engine: String,
    pdf_base64: Option<String>,
    error: Option<String>,
}

/// Returns the persisted output folder path from settings.json, if set and still valid.
#[tauri::command]
fn get_save_folder(app: AppHandle) -> Result<Option<String>, String> {
    let store = app.store(SETTINGS_FILE).map_err(|e| e.to_string())?;
    if let Some(val) = store.get(SAVE_FOLDER_KEY) {
        if let Some(path_str) = val.as_str() {
            if Path::new(path_str).exists() {
                return Ok(Some(path_str.to_string()));
            }
        }
    }
    Ok(None)
}

/// Opens a native OS folder picker without deadlocking the main UI thread,
/// and persists the chosen folder in settings.json.
#[tauri::command]
async fn pick_save_folder(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = mpsc::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder);
    });

    let chosen = rx.recv().map_err(|e| e.to_string())?;
    if let Some(file_path) = chosen {
        let path_str = file_path.to_string();
        let store = app.store(SETTINGS_FILE).map_err(|e| e.to_string())?;
        store.set(SAVE_FOLDER_KEY, serde_json::json!(path_str));
        store.save().map_err(|e| e.to_string())?;
        return Ok(Some(path_str));
    }
    Ok(None)
}

/// Saves a base64-encoded PDF directly into the persisted output folder.
#[tauri::command]
fn save_pdf_to_folder(
    folder_path: String,
    file_name: String,
    data_base64: String,
) -> Result<String, String> {
    let bytes = BASE64
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("Invalid PDF base64 data: {}", e))?;

    let mut clean_name: String = file_name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();

    if clean_name.trim().is_empty() {
        clean_name = "SwiftPDF_Document.pdf".to_string();
    }
    if !clean_name.to_lowercase().ends_with(".pdf") {
        clean_name.push_str(".pdf");
    }

    let dir = PathBuf::from(&folder_path);
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Cannot create folder: {}", e))?;
    }

    let full_path = dir.join(&clean_name);
    fs::write(&full_path, bytes).map_err(|e| format!("Failed to write PDF: {}", e))?;
    Ok(full_path.to_string_lossy().to_string())
}

/// Searches standard installation paths and PATH for LibreOffice (soffice).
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
    let candidates = ["/usr/bin/soffice", "/usr/local/bin/soffice"];

    for path in candidates {
        let p = PathBuf::from(path);
        if p.exists() {
            return Some(p);
        }
    }

    let mut probe = Command::new("soffice");
    probe.arg("--version");
    #[cfg(target_os = "windows")]
    probe.creation_flags(CREATE_NO_WINDOW);
    if probe.output().is_ok() {
        return Some(PathBuf::from("soffice"));
    }

    None
}

/// Checks whether Microsoft Word is installed on the machine.
fn has_microsoft_word() -> bool {
    #[cfg(target_os = "windows")]
    {
        let paths = [
            r"C:\Program Files\Microsoft Office\root\Office16\WINWORD.EXE",
            r"C:\Program Files (x86)\Microsoft Office\root\Office16\WINWORD.EXE",
            r"C:\Program Files\Microsoft Office\Office16\WINWORD.EXE",
        ];
        return paths.iter().any(|p| Path::new(p).exists());
    }

    #[cfg(target_os = "macos")]
    {
        return Path::new("/Applications/Microsoft Word.app").exists();
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        false
    }
}

/// Reports which DOCX conversion engine will be used.
#[tauri::command]
fn detect_docx_engine() -> String {
    if find_libreoffice().is_some() {
        return "LibreOffice".to_string();
    }
    if has_microsoft_word() {
        return "Microsoft Word".to_string();
    }
    "Built-in".to_string()
}

/// Hybrid DOCX -> PDF conversion:
/// 1) Headless LibreOffice (fastest, exact layout)
/// 2) Microsoft Word automation (Windows COM / macOS AppleScript)
/// 3) Returns ok=false so the frontend seamlessly uses its built-in converter
#[tauri::command]
async fn convert_docx_to_pdf(file_name: String, data_base64: String) -> DocxConvertResult {
    let bytes = match BASE64.decode(data_base64.as_bytes()) {
        Ok(b) => b,
        Err(e) => {
            return DocxConvertResult {
                ok: false,
                engine: "none".into(),
                pdf_base64: None,
                error: Some(format!("Base64 decode failed: {}", e)),
            };
        }
    };

    let tmp_dir = match tempfile::tempdir() {
        Ok(d) => d,
        Err(e) => {
            return DocxConvertResult {
                ok: false,
                engine: "none".into(),
                pdf_base64: None,
                error: Some(format!("Temp dir error: {}", e)),
            };
        }
    };

    let stem = Path::new(&file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("document");
    let input_path = tmp_dir.path().join(format!("{}.docx", stem));
    let output_path = tmp_dir.path().join(format!("{}.pdf", stem));

    if let Err(e) = fs::write(&input_path, bytes) {
        return DocxConvertResult {
            ok: false,
            engine: "none".into(),
            pdf_base64: None,
            error: Some(format!("Write temp docx failed: {}", e)),
        };
    }

    // Strategy 1: Headless LibreOffice
    if let Some(soffice) = find_libreoffice() {
        let mut cmd = Command::new(soffice);
        cmd.arg("--headless")
            .arg("--convert-to")
            .arg("pdf")
            .arg("--outdir")
            .arg(tmp_dir.path())
            .arg(&input_path);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        if let Ok(st) = cmd.status() {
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

    // Strategy 2: Microsoft Word (Windows PowerShell COM)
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
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .creation_flags(CREATE_NO_WINDOW);

        if let Ok(st) = cmd.status() {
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

    // Strategy 2: Microsoft Word (macOS AppleScript)
    #[cfg(target_os = "macos")]
    if has_microsoft_word() {
        let in_str = input_path.to_string_lossy().replace('"', "\\\"");
        let out_str = output_path.to_string_lossy().replace('"', "\\\"");
        let osa_script = format!(
            "tell application \"Microsoft Word\"\n\
               open POSIX file \"{in_str}\"\n\
               set theDoc to active document\n\
               save as theDoc file name (POSIX file \"{out_str}\" as text) file format format PDF\n\
               close theDoc saving no\n\
             end tell"
        );
        if let Ok(st) = Command::new("osascript").args(["-e", &osa_script]).status() {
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

    DocxConvertResult {
        ok: false,
        engine: "Built-in".into(),
        pdf_base64: None,
        error: Some("Using built-in DOCX converter fallback".into()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_save_folder,
            pick_save_folder,
            save_pdf_to_folder,
            detect_docx_engine,
            convert_docx_to_pdf
        ])
        .run(tauri::generate_context!())
        .expect("error while running SwiftPDF");
}
