# Install a self-signed copy of the package and use it: open documents the way Explorer does, fill
# in a form and save it, close the app and start it again. For a throwaway machine (it trusts a
# new certificate and opens the webview to drive.mjs): CI only.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string] $Package,
  [Parameter(Mandatory)] [string] $IdentityName,
  [Parameter(Mandatory)] [string] $Publisher,
  [Parameter(Mandatory)] [string] $Shots
)
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "this trusts a test certificate machine-wide: run it in CI only" }
$root = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
New-Item -ItemType Directory -Force $Shots | Out-Null

$copy = Join-Path $env:RUNNER_TEMP "smoke.msix"
Copy-Item $Package $copy -Force
$cert = New-SelfSignedCertificate -Type Custom -Subject $Publisher -KeyUsage DigitalSignature `
  -CertStoreLocation "Cert:\CurrentUser\My" `
  -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
$cer = Join-Path $env:RUNNER_TEMP "smoke.cer"
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation "Cert:\LocalMachine\TrustedPeople" | Out-Null

$signtool = Get-ChildItem (Join-Path ${env:ProgramFiles(x86)} "Windows Kits/10/bin") -Recurse -Filter signtool.exe |
  Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName | Select-Object -Last 1
& $signtool.FullName sign /fd SHA256 /sha1 $cert.Thumbprint $copy
if ($LASTEXITCODE -ne 0) { throw "signing the test copy failed" }

# The Appx cmdlets live in Windows PowerShell on some runner images.
powershell -NoProfile -Command "Add-AppxPackage -Path '$copy'"
if ($LASTEXITCODE -ne 0) { throw "the package did not install" }
$family = powershell -NoProfile -Command "(Get-AppxPackage -Name '$IdentityName').PackageFamilyName"
if (-not $family) { throw "the package is not installed" }
$app = "$family!Paperwren"
Write-Host "Installed $family"

# Lets drive.mjs look inside the app's webview.
$policy = "HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments"
New-Item -Path $policy -Force | Out-Null
New-ItemProperty -Path $policy -Name "paperwren.exe" -Value "--remote-debugging-port=9222" -Force | Out-Null

# What Explorer does for a double-click on a file of a packaged app.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager {
  void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app, [MarshalAs(UnmanagedType.LPWStr)] string args, int options, out uint pid);
  void ActivateForFile([MarshalAs(UnmanagedType.LPWStr)] string app, IntPtr items, [MarshalAs(UnmanagedType.LPWStr)] string verb, out uint pid);
}
[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class ApplicationActivationManager {}
public static class Packaged {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, [In] ref Guid id, out IntPtr item);
  [DllImport("shell32.dll", PreserveSig = false)]
  static extern void SHCreateShellItemArrayFromShellItem(IntPtr item, [In] ref Guid id, out IntPtr items);
  public static void Open(string app, string path) {
    Guid itemId = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
    Guid arrayId = new Guid("b63ea76d-1f85-456f-a19c-48159efa858b");
    IntPtr item, items; uint pid;
    SHCreateItemFromParsingName(path, IntPtr.Zero, ref itemId, out item);
    SHCreateShellItemArrayFromShellItem(item, ref arrayId, out items);
    ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateForFile(app, items, "open", out pid);
  }
}
'@

function Save-Screen([string] $Name) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $shot = [System.Drawing.Bitmap]::new($area.Width, $area.Height)
  $g = [System.Drawing.Graphics]::FromImage($shot)
  $g.CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
  $shot.Save((Join-Path $Shots "$Name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $shot.Dispose()
}
function Wait-Title([string] $Title) {
  $deadline = (Get-Date).AddSeconds(60)
  do {
    Start-Sleep -Milliseconds 300
    $found = Get-Process paperwren -ErrorAction SilentlyContinue | Where-Object MainWindowTitle -eq $Title
  } until ($found -or (Get-Date) -gt $deadline)
  Save-Screen ($Title -replace '[^\w.]+', '-')
  if (-not $found) {
    $seen = (Get-Process paperwren -ErrorAction SilentlyContinue).MainWindowTitle -join "', '"
    throw "no window '$Title' (seen: '$seen')"
  }
  Write-Host "Window: $Title"
}

$docs = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "paperwren-test"
New-Item -ItemType Directory -Force $docs | Out-Null
$files = "sample.docx", "features/birds.xlsx", "sample.pptx", "features/book.epub", "features/form.pdf"
$names = foreach ($file in $files) {
  Copy-Item (Join-Path $root "fixtures/$file") $docs
  Split-Path $file -Leaf
}

# The first file starts the app; the others go to it as tabs.
foreach ($name in $names) {
  [Packaged]::Open($app, (Join-Path $docs $name))
  Wait-Title "$name - Paperwren"
}
if (@(Get-Process paperwren).Count -ne 1) { throw "a second copy of the app stayed open" }

$saved = Join-Path $docs "saved.pdf"
node (Join-Path $PSScriptRoot "drive.mjs") use $Shots $saved @names
if ($LASTEXITCODE -ne 0) { Save-Screen "failed"; throw "using the app failed" }

Get-Process paperwren | ForEach-Object { $_.CloseMainWindow() | Out-Null }
$deadline = (Get-Date).AddSeconds(20)
while ((Get-Process paperwren -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
if (Get-Process paperwren -ErrorAction SilentlyContinue) { throw "the app did not close" }

Start-Process "shell:AppsFolder\$app"
Wait-Title "Paperwren"
node (Join-Path $PSScriptRoot "drive.mjs") again $Shots $saved @names
if ($LASTEXITCODE -ne 0) { Save-Screen "failed"; throw "the second start failed" }
Write-Host "The Store package works: opens, shows, saves and remembers."
