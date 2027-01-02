# Install, update and uninstall the built setup .exe and .msi, and read in the registry what each did
# to the file types: offered under "Open with", no default taken, and everything given back. It also
# puts the PC in the state versions up to 1.15.0 left it in, and checks that an update repairs it
# (src-tauri/windows/installer.nsh, file-types.wxs).
#
#   ./scripts/check-windows-installer.ps1 -Setup Paperwren_x64-setup.exe -Msi Paperwren_x64_en-US.msi
#
# For a throwaway machine: it writes file types of its own into the registry. CI only.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string] $Setup,
  [string] $Msi
)
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "this changes the PC's file types: run it in CI only" }
$Setup = (Resolve-Path $Setup).Path
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

$app = Join-Path $env:LOCALAPPDATA "Paperwren"
$exe = Join-Path $app "paperwren.exe"
$open = "`"$exe`" `"%1`""
$other = '"C:\Other\other.exe" "%1"'
$classes = "Software\Classes"
$choices = "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts"
$capabilities = "Software\paperwren\Paperwren\Capabilities"

$types = foreach ($type in (Get-Content "$root/src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json).bundle.fileAssociations) {
  foreach ($ext in $type.ext) { [pscustomobject]@{ Ext = $ext; Name = $type.name } }
}
if ($types.Count -lt 30) { throw "tauri.conf.json lists only $($types.Count) file types" }

# The registry API itself: PowerShell's own paths cannot tell a default value that is missing from one
# that is empty.
$user = [Microsoft.Win32.Registry]::CurrentUser
$machine = [Microsoft.Win32.Registry]::LocalMachine
function Get-Value([string] $Path, [string] $Name = "", $Hive = $user) {
  $key = $Hive.OpenSubKey($Path)
  if (-not $key) { return $null }
  try { return $key.GetValue($Name, $null) } finally { $key.Close() }
}
function Set-Value([string] $Path, [string] $Name, [string] $Value) {
  $key = $user.CreateSubKey($Path)
  try { $key.SetValue($Name, $Value) } finally { $key.Close() }
}
function Test-Key([string] $Path, $Hive = $user) {
  $key = $Hive.OpenSubKey($Path)
  if (-not $key) { return $false }
  $key.Close()
  return $true
}
function Test-Value([string] $Path, [string] $Name) {
  $key = $user.OpenSubKey($Path)
  if (-not $key) { return $false }
  try { return $key.GetValueNames() -contains $Name } finally { $key.Close() }
}
function Read-Tree([string] $Path) {
  $key = $user.OpenSubKey($Path)
  if (-not $key) { return }
  try {
    "$Path"
    foreach ($name in ($key.GetValueNames() | Sort-Object)) { "$Path [$name] = $($key.GetValue($name))" }
    foreach ($sub in ($key.GetSubKeyNames() | Sort-Object)) { Read-Tree "$Path\$sub" }
  } finally { $key.Close() }
}
# Everything an installer of ours may touch, one line for each key and value.
function Read-State {
  foreach ($type in $types) { Read-Tree "$classes\.$($type.Ext)" }
  foreach ($name in ($types.Name | Sort-Object -Unique)) { Read-Tree "$classes\$name" }
  foreach ($type in $types) { Read-Tree "$classes\Paperwren.$($type.Ext)" }
  Read-Tree $capabilities
  "registered = $(Get-Value "Software\RegisteredApplications" "Paperwren")"
}

$script:failed = 0
function Assert-Equal($Expected, $Actual, [string] $What) {
  if ("$Expected" -ceq "$Actual") { return }
  $script:failed++
  Write-Host "::error::$What - expected '$Expected', found '$Actual'"
}
function Assert-Same([string[]] $Expected, [string[]] $Actual, [string] $What) {
  $different = Compare-Object @($Expected) @($Actual) -CaseSensitive
  if (-not $different) { return }
  $script:failed++
  Write-Host "::error::$What"
  $different | ForEach-Object { Write-Host "  $($_.SideIndicator) $($_.InputObject)" }
}
function Assert-Offered([string] $When) {
  foreach ($type in $types) {
    $ext = $type.Ext
    Assert-Equal $true (Test-Value "$classes\.$ext\OpenWithProgids" "Paperwren.$ext") "$When`: .$ext under Open with"
    Assert-Equal $open (Get-Value "$classes\Paperwren.$ext\shell\open\command") "$When`: what opens .$ext"
    Assert-Equal "Paperwren.$ext" (Get-Value "$capabilities\FileAssociations" ".$ext") "$When`: .$ext in Default apps"
  }
  Assert-Equal $capabilities (Get-Value "Software\RegisteredApplications" "Paperwren") "$When`: the entry in Default apps"
  Assert-Equal "Paperwren" (Get-Value $capabilities "ApplicationName") "$When`: the name in Default apps"
}

function Install([string[]] $With = @()) {
  if ($With -contains "/UPDATE") {
    # These updates run back to back. Let Windows release both binaries before
    # setup replaces them. Never retry a failed install or ignore its exit code.
    foreach ($path in @($exe, (Join-Path $app "uninstall.exe"))) {
      # The first repair simulates leftover associations after uninstall.
      if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
      $deadline = [DateTime]::UtcNow.AddSeconds(30)
      while ($true) {
        try {
          [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None).Dispose()
          break
        } catch [IO.IOException] {
          if (($_.Exception.HResult -band 0xffff) -notin 32, 33 -or [DateTime]::UtcNow -ge $deadline) { throw }
          Start-Sleep -Milliseconds 250
        }
      }
    }
  }
  $run = Start-Process $Setup -ArgumentList (@("/S") + $With) -Wait -PassThru
  if ($run.ExitCode -ne 0) { throw "setup /S $With ended with $($run.ExitCode)" }
  if (-not (Test-Path $exe)) { throw "nothing was installed at $exe" }
}
function Uninstall {
  $uninstaller = Join-Path $app "uninstall.exe"
  Start-Process $uninstaller -ArgumentList "/S" -Wait
  # It copies itself elsewhere first, and that copy does the work.
  $deadline = (Get-Date).AddSeconds(60)
  while ((Test-Path $uninstaller) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
  if (Test-Path $uninstaller) { throw "the uninstaller did not finish" }
  Start-Sleep -Seconds 2
}

Write-Host "== A PC with other apps on it"
# One app the person uses for Word files, and one that happens to use a name earlier versions of
# Paperwren used as well.
Set-Value "$classes\Other.Word\shell\open\command" "" $other
Set-Value "$classes\.docx" "" "Other.Word"
Set-Value "$classes\.docx" "Content Type" "application/x-other"
Set-Value "$classes\.docx\OpenWithProgids" "Other.Word" ""
Set-Value "$classes\Markdown document\shell\open\command" "" $other
Set-Value "$classes\.md" "" "Markdown document"
$before = Read-State

Write-Host "== Install"
Install
Assert-Offered "after an install"
foreach ($type in $types) {
  $was = switch ($type.Ext) { "docx" { "Other.Word" } "md" { "Markdown document" } default { $null } }
  Assert-Equal $was (Get-Value "$classes\.$($type.Ext)") "the default app for .$($type.Ext) after an install"
}
$installed = Read-State
Assert-Same @() @($installed | Where-Object { $_ -match "_backup" }) "a saved value, where nothing was taken"

Write-Host "== Update, as the app does it"
Install "/UPDATE"
Assert-Same $installed (Read-State) "an update changed the file types"

Write-Host "== Uninstall"
Uninstall
Assert-Same $before (Read-State) "an uninstall did not put the file types back"

Write-Host "== The state 1.15.0 left"
# After one update each saved value is Paperwren's own name. The differences stand for what else is
# found on real PCs.
foreach ($type in $types | Where-Object Ext -notin "md", "markdown") {
  Set-Value "$classes\.$($type.Ext)" "" $type.Name
  Set-Value "$classes\.$($type.Ext)" "$($type.Name)_backup" $type.Name
  Set-Value "$classes\$($type.Name)" "" $type.Name
  Set-Value "$classes\$($type.Name)\DefaultIcon" "" "`"$exe`",0"
  Set-Value "$classes\$($type.Name)\shell" "" "open"
  Set-Value "$classes\$($type.Name)\shell\open" "" "Open with Paperwren"
  Set-Value "$classes\$($type.Name)\shell\open\command" "" $open
}
# Installed once and never updated: the app before it is still known.
Set-Value "$classes\.docx" "Word document_backup" "Other.Word"
# The app before it has been uninstalled since.
Set-Value "$classes\.rtf" "Rich Text document_backup" "Gone.App"
# Another app has taken the type since.
Set-Value "$classes\Other.Text\shell\open\command" "" $other
Set-Value "$classes\.odt" "" "Other.Text"
# The person chose Paperwren in Windows, which kept the old name.
Set-Value "$choices\.pptx\UserChoice" "ProgId" "PowerPoint presentation"
# An old uninstaller ran: the class is gone, its name is not.
$user.DeleteSubKeyTree("$classes\EPUB book")
$markdown = @(Read-Tree "$classes\.md") + @(Read-Tree "$classes\Markdown document")

foreach ($round in "the repairing update", "the update after it") {
  Install "/UPDATE"
  Assert-Offered "after $round"
  foreach ($type in $types | Where-Object Ext -notin "md", "markdown") {
    $now = switch ($type.Ext) { "docx" { "Other.Word" } "odt" { "Other.Text" } default { $null } }
    Assert-Equal $now (Get-Value "$classes\.$($type.Ext)") "the default app for .$($type.Ext) after $round"
    Assert-Equal $null (Get-Value "$classes\.$($type.Ext)" "$($type.Name)_backup") "the saved value of .$($type.Ext) after $round"
    if ($type.Name -ne "PowerPoint presentation") {
      Assert-Equal $false (Test-Key "$classes\$($type.Name)") "the old class '$($type.Name)' after $round"
    }
  }
  # The choice still opens Paperwren.
  Assert-Equal "PowerPoint presentation" (Get-Value "$choices\.pptx\UserChoice" "ProgId") "the person's choice after $round"
  Assert-Equal $open (Get-Value "$classes\PowerPoint presentation\shell\open\command") "what the choice opens after $round"
  # The other app's class of the same name is not ours to touch.
  $still = @(Read-Tree "$classes\.md" | Where-Object { $_ -notmatch "OpenWithProgids" }) + @(Read-Tree "$classes\Markdown document")
  Assert-Same $markdown $still "another app's Markdown files after $round"
}

Write-Host "== Uninstall after the repair"
Uninstall
Assert-Equal "Other.Word" (Get-Value "$classes\.docx") "Word files go back to the app before Paperwren"
Assert-Equal "Other.Text" (Get-Value "$classes\.odt") "the app that took .odt keeps it"
Assert-Equal "PowerPoint presentation" (Get-Value "$choices\.pptx\UserChoice" "ProgId") "a choice made in Windows is never touched"
$left = Read-State | Where-Object { $_ -match "Paperwren" }
Assert-Same @() @($left) "left behind by an uninstall"
foreach ($name in ($types.Name | Sort-Object -Unique | Where-Object { $_ -ne "Markdown document" })) {
  Assert-Equal $false (Test-Key "$classes\$name") "the old class '$name' after an uninstall"
}

if ($Msi) {
  Write-Host "== The .msi, which installs for everyone"
  $Msi = (Resolve-Path $Msi).Path
  # The setup .exe leaves the folder it used, for the next time; the .msi would go there too.
  $user.DeleteSubKeyTree("Software\paperwren", $false)
  $was = @{}
  foreach ($type in $types) { $was[$type.Ext] = Get-Value "$classes\.$($type.Ext)" "" $machine }
  $run = Start-Process msiexec -ArgumentList "/i `"$Msi`" /qn /norestart" -Wait -PassThru
  if ($run.ExitCode -notin 0, 3010) { throw "the .msi ended with $($run.ExitCode)" }
  foreach ($type in $types) {
    $ext = $type.Ext
    Assert-Equal $was[$ext] (Get-Value "$classes\.$ext" "" $machine) "the default app for .$ext after the .msi"
    Assert-Equal "Paperwren.$ext" (Get-Value "Software\Paperwren\Capabilities\FileAssociations" ".$ext" $machine) "the .msi offers .$ext"
  }
  $command = Get-Value "$classes\Paperwren.docx\shell\open\command" "" $machine
  if ("$command" -notmatch '^"(?<exe>.+)" "%1"$' -or -not (Test-Path $Matches.exe)) {
    $script:failed++
    Write-Host "::error::the .msi opens .docx with '$command'"
  }
  Assert-Equal "Software\Paperwren\Capabilities" (Get-Value "Software\RegisteredApplications" "Paperwren" $machine) "the .msi in Default apps"
  $run = Start-Process msiexec -ArgumentList "/x `"$Msi`" /qn /norestart" -Wait -PassThru
  if ($run.ExitCode -notin 0, 3010) { throw "removing the .msi ended with $($run.ExitCode)" }
  foreach ($type in $types) {
    $ext = $type.Ext
    Assert-Equal $was[$ext] (Get-Value "$classes\.$ext" "" $machine) "the default app for .$ext after the .msi is removed"
    Assert-Equal $false (Test-Key "$classes\Paperwren.$ext" $machine) "the .msi's class for .$ext after it is removed"
  }
  Assert-Equal $null (Get-Value "Software\RegisteredApplications" "Paperwren" $machine) "the .msi's entry in Default apps after it is removed"
}

if ($failed) { throw "$failed checks failed" }
Write-Host "File types: installed, updated, repaired and given back."
