; File types in the setup .exe (bundle > windows > nsis > installerHooks in
; tauri.windows.conf.json). Tauri's installer inserts the NSIS_HOOK_ macros
; at the end of this file, in every kind of install: with its window, as an
; update (/P /UPDATE) and silent (/S).
;
; Tauri would register each of `fileAssociations` as the default app for its
; ending, and save the app that was there beside it. Each update then saved
; Paperwren's own name over that, so an uninstall had nothing to give back.
; The list is empty on Windows for that reason, and this file:
;
; - offers Paperwren under "Open with" and in Settings > Default apps, and
;   leaves the choice of a default to the person;
; - gives back what versions up to 1.15.0 took;
; - takes all of it out again on an uninstall.
;
; A choice made in Windows itself is kept under ...\FileExts\.pdf\UserChoice.
; That is only ever read here. HKCU is the person's own part of the
; registry; SHCTX is the same place in this installer, which installs for
; one person.

!define PW_CLASSES "Software\Classes"
!define PW_FILE_EXTS "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts"

; Every ending and what its files are called. The same endings as
; `fileAssociations` in tauri.conf.json (a unit test compares them). The
; name is also the class that versions up to 1.15.0 registered.
!macro PW_EACH_TYPE ACTION
  !insertmacro ${ACTION} "pdf" "PDF document"
  !insertmacro ${ACTION} "docx" "Word document"
  !insertmacro ${ACTION} "docm" "Word document"
  !insertmacro ${ACTION} "dotx" "Word document"
  !insertmacro ${ACTION} "dotm" "Word document"
  !insertmacro ${ACTION} "doc" "Word 97-2003 document"
  !insertmacro ${ACTION} "dot" "Word 97-2003 document"
  !insertmacro ${ACTION} "xlsx" "Excel workbook"
  !insertmacro ${ACTION} "xlsm" "Excel workbook"
  !insertmacro ${ACTION} "xlsb" "Excel workbook"
  !insertmacro ${ACTION} "xltx" "Excel workbook"
  !insertmacro ${ACTION} "xltm" "Excel workbook"
  !insertmacro ${ACTION} "xls" "Excel 97-2003 workbook"
  !insertmacro ${ACTION} "xlt" "Excel 97-2003 workbook"
  !insertmacro ${ACTION} "csv" "Comma-separated values"
  !insertmacro ${ACTION} "tsv" "Comma-separated values"
  !insertmacro ${ACTION} "pptx" "PowerPoint presentation"
  !insertmacro ${ACTION} "pptm" "PowerPoint presentation"
  !insertmacro ${ACTION} "ppsx" "PowerPoint presentation"
  !insertmacro ${ACTION} "ppsm" "PowerPoint presentation"
  !insertmacro ${ACTION} "potx" "PowerPoint presentation"
  !insertmacro ${ACTION} "potm" "PowerPoint presentation"
  !insertmacro ${ACTION} "ppt" "PowerPoint 97-2003 presentation"
  !insertmacro ${ACTION} "pps" "PowerPoint 97-2003 presentation"
  !insertmacro ${ACTION} "pot" "PowerPoint 97-2003 presentation"
  !insertmacro ${ACTION} "odt" "OpenDocument text"
  !insertmacro ${ACTION} "ott" "OpenDocument text"
  !insertmacro ${ACTION} "ods" "OpenDocument spreadsheet"
  !insertmacro ${ACTION} "ots" "OpenDocument spreadsheet"
  !insertmacro ${ACTION} "odp" "OpenDocument presentation"
  !insertmacro ${ACTION} "otp" "OpenDocument presentation"
  !insertmacro ${ACTION} "rtf" "Rich Text document"
  !insertmacro ${ACTION} "epub" "EPUB book"
  !insertmacro ${ACTION} "cbz" "Comic book archive"
  !insertmacro ${ACTION} "md" "Markdown document"
  !insertmacro ${ACTION} "markdown" "Markdown document"
  !insertmacro ${ACTION} "vcf" "vCard contacts"
  !insertmacro ${ACTION} "glb" "3D model"
  !insertmacro ${ACTION} "eml" "Email message"
  !insertmacro ${ACTION} "msg" "Outlook message"
  !insertmacro ${ACTION} "ics" "Calendar event"
  !insertmacro ${ACTION} "pages" "Pages document"
  !insertmacro ${ACTION} "numbers" "Numbers spreadsheet"
  !insertmacro ${ACTION} "key" "Keynote presentation"
!macroend

; A class that opens files with the installed Paperwren.
!macro PW_WRITE_CLASS CLASS NAME
  WriteRegStr SHCTX "${PW_CLASSES}\${CLASS}" "" "${NAME}"
  WriteRegStr SHCTX "${PW_CLASSES}\${CLASS}\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr SHCTX "${PW_CLASSES}\${CLASS}\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

; $R0 becomes 1 when the old class NAME is Paperwren's, or is not there (an
; old uninstaller deletes the class and leaves its name behind). "PDF
; document" is a name other apps use too, and what is theirs stays as it is.
!macro PW_IS_OURS NAME
  StrCpy $R0 1
  ReadRegStr $R1 SHCTX "${PW_CLASSES}\${NAME}\shell\open\command" ""
  ${If} $R1 == ""
    EnumRegKey $R1 SHCTX "${PW_CLASSES}\${NAME}" 0
    ${If} $R1 != ""
      StrCpy $R0 0
    ${EndIf}
  ${Else}
    StrLen $R2 '\${MAINBINARYNAME}.exe" "%1"'
    StrCpy $R1 $R1 "" -$R2
    ${If} $R1 != '\${MAINBINARYNAME}.exe" "%1"'
      StrCpy $R0 0
    ${EndIf}
  ${EndIf}
!macroend

; Give the ending back to the app it opened with before Paperwren took it.
; Where that was not saved, was saved as Paperwren's own name, or has gone
; since, the ending is left with no app of its own here, and Windows goes by
; the one registered for everyone, or asks.
!macro PW_GIVE_BACK EXT NAME
  !insertmacro PW_IS_OURS "${NAME}"
  ${If} $R0 = 1
    ReadRegStr $R1 SHCTX "${PW_CLASSES}\.${EXT}" ""
    ${If} $R1 == "${NAME}"
      ReadRegStr $R2 SHCTX "${PW_CLASSES}\.${EXT}" "${NAME}_backup"
      StrCpy $R3 ""
      ${If} $R2 != ""
      ${AndIf} $R2 != "${NAME}"
        EnumRegKey $R3 HKCR "$R2" 0
      ${EndIf}
      ${If} $R3 == ""
        DeleteRegValue SHCTX "${PW_CLASSES}\.${EXT}" ""
      ${Else}
        WriteRegStr SHCTX "${PW_CLASSES}\.${EXT}" "" "$R2"
      ${EndIf}
    ${EndIf}
    DeleteRegValue SHCTX "${PW_CLASSES}\.${EXT}" "${NAME}_backup"
    DeleteRegKey /ifempty SHCTX "${PW_CLASSES}\.${EXT}"
  ${EndIf}
!macroend

!macro PW_DROP_OLD_CLASS EXT NAME
  !insertmacro PW_IS_OURS "${NAME}"
  ${If} $R0 = 1
    DeleteRegKey SHCTX "${PW_CLASSES}\${NAME}"
  ${EndIf}
!macroend

; The person chose Paperwren for this ending in Windows, and Windows wrote
; that down under the old name. Without the class the choice would lead
; nowhere. UserChoiceLatest is where newer versions of Windows 11 keep it.
!macro PW_KEEP_CHOICE EXT NAME
  ReadRegStr $R3 HKCU "${PW_FILE_EXTS}\.${EXT}\UserChoice" "ProgId"
  ReadRegStr $R4 HKCU "${PW_FILE_EXTS}\.${EXT}\UserChoiceLatest\ProgId" "ProgId"
  ${If} $R3 == "${NAME}"
  ${OrIf} $R4 == "${NAME}"
    !insertmacro PW_IS_OURS "${NAME}"
    ${If} $R0 = 1
      !insertmacro PW_WRITE_CLASS "${NAME}" "${NAME}"
    ${EndIf}
  ${EndIf}
!macroend

!macro PW_OFFER EXT NAME
  !insertmacro PW_WRITE_CLASS "Paperwren.${EXT}" "${NAME}"
  WriteRegStr SHCTX "${PW_CLASSES}\.${EXT}\OpenWithProgids" "Paperwren.${EXT}" ""
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities\FileAssociations" ".${EXT}" "Paperwren.${EXT}"
!macroend

!macro PW_WITHDRAW EXT NAME
  DeleteRegKey SHCTX "${PW_CLASSES}\Paperwren.${EXT}"
  DeleteRegValue SHCTX "${PW_CLASSES}\.${EXT}\OpenWithProgids" "Paperwren.${EXT}"
  DeleteRegKey /ifempty SHCTX "${PW_CLASSES}\.${EXT}\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "${PW_CLASSES}\.${EXT}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro PW_EACH_TYPE PW_GIVE_BACK
  !insertmacro PW_EACH_TYPE PW_DROP_OLD_CLASS
  !insertmacro PW_EACH_TYPE PW_KEEP_CHOICE
  !insertmacro PW_EACH_TYPE PW_OFFER
  ; Settings > Apps > Default apps lists the apps named here.
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities" "ApplicationDescription" "Open, mark and sign documents, offline."
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities" "ApplicationIcon" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${MANUPRODUCTKEY}\Capabilities"
  !insertmacro UPDATEFILEASSOC
  ClearErrors
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; An update puts all of this back a moment later.
  ${If} $UpdateMode <> 1
    !insertmacro PW_EACH_TYPE PW_GIVE_BACK
    !insertmacro PW_EACH_TYPE PW_DROP_OLD_CLASS
    !insertmacro PW_EACH_TYPE PW_WITHDRAW
    DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}\Capabilities"
    !insertmacro UPDATEFILEASSOC
    ClearErrors
  ${EndIf}
!macroend
