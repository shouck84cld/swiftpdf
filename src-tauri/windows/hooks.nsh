; SwiftPDF NSIS installer hooks (used by the -setup.exe installer, not the .msi)

!macro SWIFTPDF_ADD_EXT EXT
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\SwiftPDF" "" "Open in SwiftPDF"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\SwiftPDF" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\SwiftPDF" "MultiSelectModel" "Player"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\SwiftPDF\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "SwiftPDF.Document" ""
!macroend

!macro SWIFTPDF_REMOVE_EXT EXT
  DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\SwiftPDF"
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "SwiftPDF.Document"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\SwiftPDF.Document" "" "SwiftPDF Document"
  WriteRegStr SHCTX "Software\Classes\SwiftPDF.Document\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\SwiftPDF.Document\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  !insertmacro SWIFTPDF_ADD_EXT "pdf"
  !insertmacro SWIFTPDF_ADD_EXT "png"
  !insertmacro SWIFTPDF_ADD_EXT "jpg"
  !insertmacro SWIFTPDF_ADD_EXT "jpeg"
  !insertmacro SWIFTPDF_ADD_EXT "webp"
  !insertmacro SWIFTPDF_ADD_EXT "docx"
  CreateShortCut "$SENDTO\SwiftPDF.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro SWIFTPDF_REMOVE_EXT "pdf"
  !insertmacro SWIFTPDF_REMOVE_EXT "png"
  !insertmacro SWIFTPDF_REMOVE_EXT "jpg"
  !insertmacro SWIFTPDF_REMOVE_EXT "jpeg"
  !insertmacro SWIFTPDF_REMOVE_EXT "webp"
  !insertmacro SWIFTPDF_REMOVE_EXT "docx"
  DeleteRegKey SHCTX "Software\Classes\SwiftPDF.Document"
  Delete "$SENDTO\SwiftPDF.lnk"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
