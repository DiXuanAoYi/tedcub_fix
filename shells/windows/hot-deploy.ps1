param(
  [string]$TargetDir = "C:\Users\13727\Downloads\Tedcub-Windows-x64 (1)",
  [switch]$RebuildExe,
  [switch]$SkipBuild,
  [switch]$SyncDeps,
  [switch]$NoRestart
)

$ErrorActionPreference = "Stop"

$ShellDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = (Resolve-Path (Join-Path $ShellDir "..\..")).Path

if (-not (Test-Path -LiteralPath $TargetDir)) {
  throw "Target deployment directory not found: $TargetDir"
}
$ResolvedTarget = (Resolve-Path -LiteralPath $TargetDir).Path
$AppDir = Join-Path $ResolvedTarget "app"
if (-not (Test-Path -LiteralPath $AppDir)) {
  throw "Target directory does not look like a Tedcub Windows portable folder (missing app\): $ResolvedTarget"
}

$PkgJson = Get-Content (Join-Path $RootDir "package.json") -Raw | ConvertFrom-Json
$ServerPkg = Get-Content (Join-Path $RootDir "packages\server\package.json") -Raw | ConvertFrom-Json
$AppVersion = if ($PkgJson.version) { [string]$PkgJson.version } else { "0.1.42" }
$AppBuild = if ($PkgJson.tedcubBuild) { [string]$PkgJson.tedcubBuild } else { "050" }

Write-Host "[tedcub-hot-deploy] Deploying Tedcub v$AppVersion ($AppBuild) -> $ResolvedTarget"

# 1. Build server + web (and native Tedcub.exe only when requested)
if (-not $SkipBuild) {
  Push-Location $RootDir
  try {
    if ($RebuildExe) {
      Write-Host "[tedcub-hot-deploy] Running full build-app.ps1 (server + web + Tedcub.exe)..."
      & (Join-Path $ShellDir "build-app.ps1")
      if ($LASTEXITCODE -ne 0) { throw "build-app.ps1 failed" }
    } else {
      Write-Host "[tedcub-hot-deploy] Building server bundle and web UI..."
      npm run build:server
      if ($LASTEXITCODE -ne 0) { throw "npm run build:server failed" }
      npm run build:web
      if ($LASTEXITCODE -ne 0) { throw "npm run build:web failed" }
    }
  } finally {
    Pop-Location
  }
}

$ServerBundle = Join-Path $RootDir "packages\server\dist\server.mjs"
$WebDistDir = Join-Path $RootDir "packages\web-chat\dist"
if (-not (Test-Path -LiteralPath $ServerBundle)) { throw "Missing server bundle: $ServerBundle" }
if (-not (Test-Path -LiteralPath (Join-Path $WebDistDir "index.html"))) { throw "Missing web dist: $WebDistDir" }

# 2. Stop ONLY processes running from $ResolvedTarget (never touch other node/remotion/vite processes)
$escapedTarget = [Regex]::Escape($ResolvedTarget.TrimEnd('\'))
$matchingProcs = @(Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq "Tedcub.exe" -or $_.Name -eq "node.exe") -and (
    ($_.ExecutablePath -and $_.ExecutablePath -match "^$escapedTarget(\\|$)") -or
    ($_.CommandLine -and $_.CommandLine -match $escapedTarget)
  )
})

$hadRunningTedcub = $false
if ($matchingProcs.Count -gt 0) {
  Write-Host "[tedcub-hot-deploy] Stopping $($matchingProcs.Count) running process(es) inside target folder..."
  foreach ($proc in $matchingProcs) {
    if ($proc.Name -eq "Tedcub.exe") { $hadRunningTedcub = $true }
    try {
      Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
      Write-Host "  - Stopped $($proc.Name) (PID $($proc.ProcessId))"
    } catch {
      Write-Warning "  - Could not stop PID $($proc.ProcessId): $_"
    }
  }
  Start-Sleep -Milliseconds 800
}

# 3. Sync built assets into target app/ (never touches %APPDATA%\Tedcub\data)
$TargetServerDist = Join-Path $AppDir "packages\server\dist"
$TargetWebDist = Join-Path $AppDir "packages\web-chat\dist"
New-Item -ItemType Directory -Force -Path $TargetServerDist | Out-Null

Copy-Item -LiteralPath $ServerBundle -Destination (Join-Path $TargetServerDist "server.mjs") -Force

if (Test-Path -LiteralPath $TargetWebDist) {
  Remove-Item -LiteralPath $TargetWebDist -Recurse -Force
}
Copy-Item -LiteralPath $WebDistDir -Destination $TargetWebDist -Recurse -Force

if (Test-Path -LiteralPath (Join-Path $RootDir "scripts\detach.mjs")) {
  New-Item -ItemType Directory -Force -Path (Join-Path $AppDir "scripts") | Out-Null
  Copy-Item -LiteralPath (Join-Path $RootDir "scripts\detach.mjs") -Destination (Join-Path $AppDir "scripts\detach.mjs") -Force
}

if (Test-Path -LiteralPath (Join-Path $RootDir "skills")) {
  $TargetSkills = Join-Path $AppDir "skills"
  if (Test-Path -LiteralPath $TargetSkills) { Remove-Item -LiteralPath $TargetSkills -Recurse -Force }
  Copy-Item -LiteralPath (Join-Path $RootDir "skills") -Destination $TargetSkills -Recurse -Force
}

foreach ($vendorSub in @("sop-md", "agentlimb", "cua-driver")) {
  $srcVendor = Join-Path $RootDir "vendor\$vendorSub"
  if (Test-Path -LiteralPath $srcVendor) {
    New-Item -ItemType Directory -Force -Path (Join-Path $AppDir "vendor") | Out-Null
    $dstVendor = Join-Path $AppDir "vendor\$vendorSub"
    if (Test-Path -LiteralPath $dstVendor) { Remove-Item -LiteralPath $dstVendor -Recurse -Force }
    Copy-Item -LiteralPath $srcVendor -Destination $dstVendor -Recurse -Force
  }
}

if ($RebuildExe) {
  $DistWinDir = Join-Path $RootDir "dist\windows"
  foreach ($bin in @("Tedcub.exe", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll")) {
    $srcBin = Join-Path $DistWinDir $bin
    if (Test-Path -LiteralPath $srcBin) {
      Copy-Item -LiteralPath $srcBin -Destination (Join-Path $ResolvedTarget $bin) -Force
    }
  }
}

# 4. Update lean app/package.json and only run npm install if runtime deps changed or -SyncDeps is set
$RuntimeDeps = [ordered]@{}
foreach ($depName in @("@earendil-works/pi-agent-core", "@earendil-works/pi-ai", "typebox")) {
  if ($PkgJson.dependencies.$depName) {
    $RuntimeDeps[$depName] = [string]$PkgJson.dependencies.$depName
  }
}
foreach ($prop in $ServerPkg.dependencies.PSObject.Properties) {
  $depName = [string]$prop.Name
  if ($depName -notlike "@chat-sop/*") {
    $RuntimeDeps[$depName] = [string]$prop.Value
  }
}

$TargetPkgPath = Join-Path $AppDir "package.json"
$PrevDepsJson = ""
if (Test-Path -LiteralPath $TargetPkgPath) {
  try {
    $PrevPkg = Get-Content -LiteralPath $TargetPkgPath -Raw | ConvertFrom-Json
    if ($PrevPkg.dependencies) {
      $PrevDepsJson = ($PrevPkg.dependencies | ConvertTo-Json -Depth 5 -Compress)
    }
  } catch {
    $PrevDepsJson = ""
  }
}
$NextDepsJson = ($RuntimeDeps | ConvertTo-Json -Depth 5 -Compress)

$EmbeddedPkg = [ordered]@{
  name         = "tedcub"
  version      = $AppVersion
  tedcubBuild  = $AppBuild
  private      = $true
  type         = "module"
  dependencies = $RuntimeDeps
}
$EmbeddedPkg | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $TargetPkgPath -Encoding UTF8

$NeedNpmInstall = $SyncDeps -or (-not (Test-Path -LiteralPath (Join-Path $AppDir "node_modules"))) -or ($PrevDepsJson -ne $NextDepsJson)
if ($NeedNpmInstall) {
  Write-Host "[tedcub-hot-deploy] Runtime dependencies changed; running npm install --omit=dev..."
  Push-Location $AppDir
  try {
    npm install --omit=dev --no-audit --no-fund --no-package-lock
    if ($LASTEXITCODE -ne 0) { throw "npm install in target app/ failed" }
  } finally {
    Pop-Location
  }
}

Write-Host "[tedcub-hot-deploy] Files synced successfully."

# 5. Relaunch Tedcub.exe if it was running (or unless -NoRestart)
$ExePath = Join-Path $ResolvedTarget "Tedcub.exe"
if (-not $NoRestart -and (Test-Path -LiteralPath $ExePath)) {
  Write-Host "[tedcub-hot-deploy] Launching $ExePath ..."
  Start-Process -FilePath $ExePath -WorkingDirectory $ResolvedTarget
} elseif ($hadRunningTedcub) {
  Write-Host "[tedcub-hot-deploy] -NoRestart specified; Tedcub.exe was stopped and not relaunched."
}

Write-Host "[tedcub-hot-deploy] Done!"
