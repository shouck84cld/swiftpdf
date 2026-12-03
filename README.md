# SwiftPDF — Fast Desktop PDF Studio (Tauri v2)

A lightweight, native-speed desktop PDF studio for **Windows** and **macOS** built with **Tauri v2**.

## Features
- **100% Offline & Private**: All PDF, image, and Word libraries are bundled locally inside the app.
- **Drag & Drop Multi-Format Ingestion**: PDF, PNG, JPG, WebP, and Word (.docx).
- **Hybrid DOCX Engine**: Automatically uses **LibreOffice** or **Microsoft Word** if installed for high-fidelity conversion, with an instant built-in fallback.
- **Visual Page Organizer & Custom Splits**: Reorder pages, rotate/delete, drop split markers between any pages, and export **1 combined PDF** or **multiple individually named PDFs**.
- **Preview, Form Filling & Text Annotations**: Auto-detects AcroForm fields (text inputs & checkboxes) and lets you place, move, resize, and style text annotations.
- **Persistent Save Folder**: Pick your output directory once and SwiftPDF remembers it across restarts.

## Build Locally
```bash
npm install
npm run vendor
npm run icons
npm run dev     # Launch desktop app
npm run build   # Compile installer (.exe / .msi / .dmg)
```

## Cloud Build (GitHub Actions)
Push this folder to GitHub, open the **Actions** tab, select **Build SwiftPDF Desktop Installers**, and click **Run workflow**.
