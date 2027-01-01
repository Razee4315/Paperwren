# Stage and pack the Microsoft Store (MSIX) edition from an already built paperwren.exe.
#
#   ./packaging/msix/build.ps1 -Exe src-tauri/target/release/paperwren.exe -Out out/msix `
#       -IdentityName 12345Name.Paperwren -Publisher "CN=GUID" -PublisherDisplayName "Name"
#
# The package comes out unsigned on purpose: the Store signs it. Needs the Windows SDK
# (makeappx.exe), which GitHub's Windows runners have.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string] $Exe,
  [Parameter(Mandatory)] [string] $Out,
  [Parameter(Mandatory)] [string] $IdentityName,
  [Parameter(Mandatory)] [string] $Publisher,
  [Parameter(Mandatory)] [string] $PublisherDisplayName,
  [string] $DisplayName = "Paperwren"
)
$ErrorActionPreference = "Stop"
# .NET calls below don't know PowerShell's current folder.
$Out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out)
$root = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
function Protect-Xml([string] $Text) { [System.Security.SecurityElement]::Escape($Text) }

# The Store keeps the fourth number for itself: it has to be 0.
$conf = Get-Content (Join-Path $root "src-tauri/tauri.conf.json") -Raw | ConvertFrom-Json
if ($conf.version -notmatch '^\d+\.\d+\.\d+$') { throw "unexpected version '$($conf.version)'" }
$version = "$($conf.version).0"

& (Join-Path $PSScriptRoot "../check-runtime.ps1") -Exe $Exe

$stage = Join-Path $Out "stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
$assets = New-Item -ItemType Directory -Force (Join-Path $stage "Assets")
Copy-Item $Exe (Join-Path $stage "paperwren.exe")
Copy-Item (Join-Path $root "LICENSE") $stage

$icons = Join-Path $root "src-tauri/icons"
foreach ($name in "StoreLogo", "Square44x44Logo", "Square71x71Logo", "Square150x150Logo", "Square310x310Logo") {
  Copy-Item (Join-Path $icons "$name.png") $assets
}
# The wide tile: the square icon centred on a clear 310x150 canvas.
Add-Type -AssemblyName System.Drawing
$mark = [System.Drawing.Image]::FromFile((Join-Path $icons "Square310x310Logo.png"))
$wide = [System.Drawing.Bitmap]::new(310, 150)
$g = [System.Drawing.Graphics]::FromImage($wide)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.DrawImage($mark, 95, 15, 120, 120)
$g.Dispose()
$wide.Save((Join-Path $assets "Wide310x150Logo.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$wide.Dispose(); $mark.Dispose()

# The same file types as the installer, from the same list.
$types = foreach ($type in $conf.bundle.fileAssociations) {
  $extensions = $type.ext | ForEach-Object { "<uap:FileType>.$(Protect-Xml $_)</uap:FileType>" }
  "<uap:Extension Category=`"windows.fileTypeAssociation`">" +
  "<uap:FileTypeAssociation Name=`"$(Protect-Xml $type.ext[0])`">" +
  "<uap:DisplayName>$(Protect-Xml $type.name)</uap:DisplayName>" +
  "<uap:SupportedFileTypes>$(-join $extensions)</uap:SupportedFileTypes>" +
  "</uap:FileTypeAssociation></uap:Extension>"
}
if (-not $types) { throw "tauri.conf.json lists no file associations" }

# The comments are for people reading the repo.
$manifest = (Get-Content (Join-Path $PSScriptRoot "AppxManifest.xml") -Raw) -replace '(?s)<!--.*?-->', ''
$values = @{
  IDENTITY_NAME = Protect-Xml $IdentityName
  PUBLISHER = Protect-Xml $Publisher
  VERSION = $version
  DISPLAY_NAME = Protect-Xml $DisplayName
  PUBLISHER_DISPLAY_NAME = Protect-Xml $PublisherDisplayName
  FILE_TYPES = -join $types
}
foreach ($key in $values.Keys) { $manifest = $manifest.Replace("{{$key}}", $values[$key]) }
if ($manifest.Contains("{{")) { throw "a manifest value was not filled in" }
[System.IO.File]::WriteAllText((Join-Path $stage "AppxManifest.xml"), $manifest.Trim())

$sdk = Join-Path ${env:ProgramFiles(x86)} "Windows Kits/10/bin"
$makeappx = Get-ChildItem $sdk -Recurse -Filter makeappx.exe |
  Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName | Select-Object -Last 1
if (-not $makeappx) { throw "makeappx.exe not found: install the Windows SDK" }

$package = Join-Path $Out "Paperwren_$($conf.version)_x64.msix"
& $makeappx.FullName pack /d $stage /p $package /o
if ($LASTEXITCODE -ne 0) { throw "makeappx failed ($LASTEXITCODE)" }
Write-Host "Packed $package"
Write-Output (Resolve-Path $package).Path
