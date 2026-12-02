# SwiftPDF — Fast Desktop PDF Studio (Tauri v2)

A lightweight, native-speed desktop PDF studio for **Windows** and **macOS** built with **Tauri v2**.

## Features
- **Drag & Drop Multi-Format Ingestion:** PDF, PNG, JPG, WebP, and Word (`.docx`)
- **Hybrid DOCX Engine:** Automatically uses **LibreOffice** or **Microsoft Word** if installed for high-fidelity conversion, with an instant built-in fallback
- **Combine & Visual Split Points:** Group pages visually, type custom filenames for every split PDF, and export individual PDFs (no ZIP)
- **Preview & Edit:** High-DPI PDF rendering, movable/resizable text annotations, and auto-detected AcroForm fields
- **Persistent Native Save Folder:** Pick your output directory once and SwiftPDF remembers it across restarts, saving files directly to disk without prompts

---

## Option A: Build Installers Automatically in the Cloud (Recommended)
No Rust or Xcode installation needed on your computer!
1. Create a new GitHub repository and push this `swiftpdf-desktop` folder to it.
2. Go to the **Actions** tab in your GitHub repo.
3. Click **Build SwiftPDF Desktop Installers** -> **Run workflow** (or push a git tag like `git tag v2.0.0 && git push --tags`).
4. Once finished (~5–8 minutes), open the **Releases** tab to download your **Windows `.exe` / `.msi`** and **macOS `.dmg`** installers!

---

## Option B: Run & Build Locally on Your PC or Mac
Prerequisites: [Node.js 18+](https://nodejs.org/) and [Rust](https://rustup.rs/) (plus Xcode Command Line Tools on Mac, or Visual Studio C++ Build Tools on Windows).

```bash
cd swiftpdf-desktop
npm install
npm run icons      # Generates .ico, .icns, and .png icons
npm run dev        # Launches SwiftPDF immediately in dev mode
npm run build      # Compiles the native .exe / .msi (Windows) or .dmg (macOS)
```
