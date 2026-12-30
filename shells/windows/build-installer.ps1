param(
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

$ShellDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = (Resolve-Path (Join-Path $ShellDir "..\..")).Path
$DistWinDir = Join-Path $RootDir "dist\windows"
$StageDir = Join-Path $RootDir "dist\windows-portable"
$IssPath = Join-Path $ShellDir "Tedcub.iss"
$IconPath = Join-Path $ShellDir "Tedcub.ico"

$PkgJson = Get-Content (Join-Path $RootDir "package.json") -Raw | ConvertFrom-Json
$AppVersion = if ($PkgJson.version) { [string]$PkgJson.version } else { "1.7.1" }
$AppBuild = if ($PkgJson.tedcubBuild) { [string]$PkgJson.tedcubBuild } else { "060" }

Write-Host "[tedcub-win-exe] Building Tedcub v$AppVersion ($AppBuild) Windows x64 Setup EXE..."

if (-not $SkipBuild -or -not (Test-Path (Join-Path $StageDir "Tedcub.exe"))) {
  & (Join-Path $ShellDir "build-zip.ps1")
  if ($LASTEXITCODE -ne 0) { throw "build-zip.ps1 failed" }
}

if (-not (Test-Path (Join-Path $StageDir "Tedcub.exe"))) {
  throw "Missing staged Tedcub.exe in $StageDir"
}

# Locate Inno Setup compiler (iscc.exe)
$IsccPath = $null
$cmd = Get-Command iscc -ErrorAction SilentlyContinue
if ($cmd) {
  $IsccPath = $cmd.Source
} else {
  $candidates = @(
    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
    "C:\Program Files\Inno Setup 6\ISCC.exe",
    (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe")
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) {
      $IsccPath = $c
      break
    }
  }
}

if (-not $IsccPath) {
  throw "Inno Setup 6 (ISCC.exe) not found. Install Inno Setup 6 or run in GitHub Actions windows-latest."
}

New-Item -ItemType Directory -Force -Path $DistWinDir | Out-Null

Write-Host "[tedcub-win-exe] Using ISCC: $IsccPath"
& $IsccPath `
  "/DAppVersion=$AppVersion" `
  "/DAppBuild=$AppBuild" `
  "/DSourceDir=$StageDir" `
  "/DOutputDir=$DistWinDir" `
  "/DIconFile=$IconPath" `
  $IssPath
if ($LASTEXITCODE -ne 0) { throw "ISCC compilation failed (exit $LASTEXITCODE)" }

$ExePath = Join-Path $DistWinDir "Tedcub-Windows-x64-Setup.exe"
if (-not (Test-Path $ExePath)) {
  throw "Expected installer not found: $ExePath"
}

$Sha = (Get-FileHash $ExePath -Algorithm SHA256).Hash.ToLower()
$SizeMb = [Math]::Round((Get-Item $ExePath).Length / 1MB, 2)
Write-Host "[tedcub-win-exe] Built installer successfully: $ExePath ($SizeMb MB, sha256=$Sha)"
