Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2
SetCompressor /SOLID lzma
RequestExecutionLevel user

!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include nsDialogs.nsh

!define PRODUCT "{{product_name}}"
!define BUNDLE "{{bundle_id}}"
!define VERSION "{{version}}"
!define EXE "{{main_binary_name}}.exe"
!define PUBLISHER "{{manufacturer}}"
!define INSTALL_KEY "Software\${PUBLISHER}\${PRODUCT}"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCT}"
!define WEBVIEW_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define WEBVIEW_KEY "Software\Microsoft\EdgeUpdate\Clients\${WEBVIEW_GUID}"

Name "${PRODUCT}"
OutFile "{{out_file}}"
InstallDir "$LOCALAPPDATA\${PRODUCT}"
InstallDirRegKey HKCU "${INSTALL_KEY}" ""
VIProductVersion "{{version_with_build}}"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "FileDescription" "${PRODUCT} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "OP Switch contributors"

{{#if installer_icon}}
!define MUI_ICON "{{installer_icon}}"
!define MUI_UNICON "{{installer_icon}}"
{{/if}}
!define MUI_ABORTWARNING
{{#if license}}
!insertmacro MUI_PAGE_LICENSE "{{license}}"
{{/if}}
!insertmacro MUI_PAGE_DIRECTORY
Page custom ShortcutPage ReadShortcutChoice
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
UninstPage custom un.DataPage un.ReadDataChoice
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

LangString CloseApp ${LANG_SIMPCHINESE} "请从系统托盘退出 ${PRODUCT} 后重试。"
LangString CloseApp ${LANG_ENGLISH} "Quit ${PRODUCT} from the system tray and retry."
LangString DeleteData ${LANG_SIMPCHINESE} "同时清除 ${PRODUCT} 的设置、备份和缓存"
LangString DeleteData ${LANG_ENGLISH} "Also remove ${PRODUCT} settings, backups and cache"
LangString DataLocked ${LANG_SIMPCHINESE} "部分应用数据正在使用。请关闭使用这些文件的程序后重试。"
LangString DataLocked ${LANG_ENGLISH} "Some app data is in use. Close the programs using these files and retry."
LangString WebViewError ${LANG_SIMPCHINESE} "WebView2 安装失败。"
LangString WebViewError ${LANG_ENGLISH} "WebView2 installation failed."
LangString ShortcutTitle ${LANG_SIMPCHINESE} "快捷方式"
LangString ShortcutTitle ${LANG_ENGLISH} "Shortcuts"
LangString ShortcutSubtitle ${LANG_SIMPCHINESE} "选择是否在桌面创建快捷方式。"
LangString ShortcutSubtitle ${LANG_ENGLISH} "Choose whether to create a desktop shortcut."
LangString CreateDesktopLink ${LANG_SIMPCHINESE} "创建桌面快捷方式"
LangString CreateDesktopLink ${LANG_ENGLISH} "Create a desktop shortcut"

Var DeleteCheckbox
Var DeleteSelected
Var DesktopCheckbox
Var DesktopSelected

Function .onInit
  SetShellVarContext current
  SetRegView 64
  ReadRegStr $0 HKCU "${INSTALL_KEY}" ""
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
  StrCpy $DesktopSelected ${BST_CHECKED}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/NODESKTOPSHORTCUT" $1
  ${IfNot} ${Errors}
    StrCpy $DesktopSelected ${BST_UNCHECKED}
  ${EndIf}
FunctionEnd

Function ShortcutPage
  !insertmacro MUI_HEADER_TEXT "$(ShortcutTitle)" "$(ShortcutSubtitle)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateCheckbox} 0 0 100% 24u "$(CreateDesktopLink)"
  Pop $DesktopCheckbox
  ${NSD_SetState} $DesktopCheckbox $DesktopSelected
  nsDialogs::Show
FunctionEnd

Function ReadShortcutChoice
  ${NSD_GetState} $DesktopCheckbox $DesktopSelected
FunctionEnd

; A mapped executable blocks the operation. Checking the file does not stop any process.
!macro RequireWritableExecutable
  ${If} ${FileExists} "$INSTDIR\${EXE}"
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${EXE}", i 0x40000000, i 7, p 0, i 3, i 0x80, p 0) p .r0'
    ${If} $0 == -1
      IfSilent +2
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(CloseApp)"
      SetErrorLevel 2
      Abort
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
!macroend

Function un.DataPage
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateCheckbox} 0 0 100% 24u "$(DeleteData)"
  Pop $DeleteCheckbox
  ${NSD_SetState} $DeleteCheckbox $DeleteSelected
  nsDialogs::Show
FunctionEnd

Function un.ReadDataChoice
  ${NSD_GetState} $DeleteCheckbox $DeleteSelected
FunctionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  StrCpy $DeleteSelected ${BST_UNCHECKED}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/PURGEDATA" $1
  ${IfNot} ${Errors}
    StrCpy $DeleteSelected ${BST_CHECKED}
  ${EndIf}
FunctionEnd

Section Install
  SetShellVarContext current
  SetRegView 64
  !insertmacro RequireWritableExecutable

  ReadRegStr $0 HKLM "Software\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WEBVIEW_GUID}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKLM "${WEBVIEW_KEY}" "pv"
  ${EndIf}
  ${If} $0 == ""
    ReadRegStr $0 HKCU "${WEBVIEW_KEY}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "/oname=WebView2Setup.exe" "{{webview2_bootstrapper_path}}"
    ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $0
    ${If} $0 != 0
      IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "$(WebViewError)"
      SetErrorLevel 3
      Abort
    ${EndIf}
  ${EndIf}

  SetOutPath "$INSTDIR"
  SetOverwrite on
  File "/oname=${EXE}" "{{main_binary_path}}"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortCut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\${EXE}"
  ${If} $DesktopSelected == ${BST_CHECKED}
    CreateShortCut "$DESKTOP\${PRODUCT}.lnk" "$INSTDIR\${EXE}"
  ${EndIf}
  WriteRegStr HKCU "${INSTALL_KEY}" "" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section Uninstall
  !insertmacro RequireWritableExecutable

  ${If} $DeleteSelected == ${BST_CHECKED}
    RMDir /r "$APPDATA\${BUNDLE}"
    RMDir /r "$LOCALAPPDATA\${BUNDLE}"
    ${If} ${FileExists} "$APPDATA\${BUNDLE}\*.*"
    ${OrIf} ${FileExists} "$LOCALAPPDATA\${BUNDLE}\*.*"
      IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "$(DataLocked)"
      SetErrorLevel 4
      Abort
    ${EndIf}
  ${EndIf}

  Delete "$INSTDIR\${EXE}"
  ${If} ${FileExists} "$INSTDIR\${EXE}"
    IfSilent +2
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(CloseApp)"
    SetErrorLevel 2
    Abort
  ${EndIf}

  Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  Delete "$SMPROGRAMS\${PRODUCT}\${PRODUCT}.lnk"
  RMDir "$SMPROGRAMS\${PRODUCT}"
  Delete "$DESKTOP\${PRODUCT}.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCT}"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "${INSTALL_KEY}"
  DeleteRegKey /ifempty HKCU "Software\${PUBLISHER}"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
