# Name the file in the Windows save window of a program, and save. It speaks to the two controls
# themselves, so it works whatever else has the focus.
[CmdletBinding()]
param([Parameter(Mandatory)] [int] $ProcessId, [Parameter(Mandatory)] [string] $File)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class SaveWindow {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr w, string text);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
  static string Class(IntPtr window) { var name = new StringBuilder(64); GetClassNameW(window, name, 64); return name.ToString(); }
  static IntPtr Control(IntPtr dialog, string type, int id) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(dialog, (w, d) => { if (Class(w) == type && GetDlgCtrlID(w) == id) { found = w; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  // The file name box is 1001 and Save is 1, in every language of Windows.
  public static bool Answer(uint process, string file) {
    bool done = false;
    EnumWindows((w, d) => {
      uint owner; GetWindowThreadProcessId(w, out owner);
      if (owner != process || !IsWindowVisible(w) || Class(w) != "#32770") return true;
      IntPtr name = Control(w, "Edit", 1001), save = Control(w, "Button", 1);
      if (name == IntPtr.Zero || save == IntPtr.Zero) return true;
      System.Threading.Thread.Sleep(700);
      SendMessageW(name, 0x000C, IntPtr.Zero, file);
      System.Threading.Thread.Sleep(300);
      PostMessageW(save, 0x00F5, IntPtr.Zero, IntPtr.Zero);
      done = true;
      return false;
    }, IntPtr.Zero);
    return done;
  }
}
'@
foreach ($i in 1..60) {
  if ([SaveWindow]::Answer($ProcessId, $File)) { Write-Host "Saved through the Windows save window."; exit 0 }
  Start-Sleep -Milliseconds 500
}
Write-Host "No save window appeared."
exit 1
