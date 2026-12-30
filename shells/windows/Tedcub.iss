#ifndef AppVersion
  #define AppVersion "1.7.1"
#endif
#ifndef AppBuild
  #define AppBuild "060"
#endif
#ifndef SourceDir
  #define SourceDir "..\..\dist\windows-portable"
#endif
#ifndef OutputDir
  #define OutputDir "..\..\dist\windows"
#endif
#ifndef IconFile
  #define IconFile "Tedcub.ico"
#endif

[Setup]
AppId={{8E9B3B2A-4D1F-4C6E-9B72-7C8A4B3E1D60}
AppName=Tedcub
AppVersion={#AppVersion}
AppVerName=Tedcub {#AppVersion} (build {#AppBuild})
AppPublisher=Tedcub
AppPublisherURL=https://github.com/DiXuanAoYi/tedcub_fix
AppSupportURL=https://github.com/DiXuanAoYi/tedcub_fix/issues
AppUpdatesURL=https://github.com/DiXuanAoYi/tedcub_fix/releases
DefaultDirName={autopf}\Tedcub
DefaultGroupName=Tedcub
AllowNoIcons=yes
OutputDir={#OutputDir}
OutputBaseFilename=Tedcub-Windows-x64-Setup
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\Tedcub.exe
UninstallDisplayName=Tedcub {#AppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
CloseApplications=yes
RestartApplications=no
DisableProgramGroupPage=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Tedcub"; Filename: "{app}\Tedcub.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\Tedcub"; Filename: "{app}\Tedcub.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Tedcub.exe"; Description: "{cm:LaunchProgram,Tedcub}"; Flags: nowait postinstall skipifsilent
