# Drives the REAL Windows "Save as" dialog that the app opens: waits for a #32770 dialog owned by the given process,
# puts the path into its "File name" box (control id 1001) and presses Save (control id 1). Prints "SAVED <path>" or exits 1.
# UI Automation finds the dialog (it is a child of the app window); the controls inside are plain Win32 windows, so they
# are driven with window messages sent to their own handles (no keystrokes, no focus needed).
param([Parameter(Mandatory)][string]$ProcessName, [Parameter(Mandatory)][string]$Path, [int]$TimeoutSec = 30)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class W32 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  // Windows only lets the foreground process hand focus on; a tap on Alt makes this process eligible (a well-known workaround).
  public static void Front(IntPtr h) {
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
  }
  public static bool IsFront(IntPtr h) { IntPtr f = GetForegroundWindow(); return f == h || IsChildOf(f, h); }
  [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr h);
  static bool IsChildOf(IntPtr f, IntPtr h) { return IsChild(h, f); }
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static IntPtr FindControl(IntPtr dlg, int id, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(dlg, (h, l) => {
      var sb = new StringBuilder(64); GetClassName(h, sb, 64);
      if (GetDlgCtrlID(h) == id && sb.ToString() == cls) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$A = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
$WM_SETTEXT = 0x000C; $WM_GETTEXTLENGTH = 0x000E; $BM_CLICK = 0x00F5
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$tries = 0
while ((Get-Date) -lt $deadline) {
  foreach ($proc in @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue)) {
    $cond = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $proc.Id)
    foreach ($w in $A::RootElement.FindAll($TS::Children, $cond)) {
      $dlgCond = New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, "#32770")
      $dlg = $w.FindFirst($TS::Children, $dlgCond)
      if ($null -eq $dlg) { continue }
      $hwnd = [IntPtr]$dlg.Current.NativeWindowHandle
      $edit = [W32]::FindControl($hwnd, 1001, "Edit")
      $save = [W32]::FindControl($hwnd, 1, "Button")
      if ($edit -eq [IntPtr]::Zero -or $save -eq [IntPtr]::Zero) { continue }
      # Messages go straight to the two controls of THIS dialog (window handles), never to whatever window is in front, so
      # nothing can be typed into another program. WM_SETTEXT is ignored by the shell's control host, but typing (WM_CHAR
      # per character after selecting the old text) is not; then the Save button is clicked with BM_CLICK.
      [void][W32]::SendMessage($edit, 0x00B1, [IntPtr]::Zero, [IntPtr](-1))   # EM_SETSEL 0..-1: select the old name
      foreach ($ch in $Path.ToCharArray()) { [void][W32]::SendMessage($edit, 0x0102, [IntPtr][int]$ch, [IntPtr]::Zero) }   # WM_CHAR
      Start-Sleep -Milliseconds 400
      [void][W32]::SendMessage($save, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)  # BM_CLICK
      for ($i = 0; $i -lt 40 -and [W32]::IsWindow($hwnd); $i++) { Start-Sleep -Milliseconds 250 }
      if ([W32]::IsWindow($hwnd)) { Write-Error "the Save dialog did not accept the file name"; exit 1 }
      Write-Output "SAVED $Path (dialog title: $($dlg.Current.Name))"
      exit 0
    }
  }
  Start-Sleep -Milliseconds 200
}
Write-Error "no save dialog appeared for $ProcessName within $TimeoutSec s"
exit 1
