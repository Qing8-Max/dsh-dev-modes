# DSH 桌面通知：托盘气泡 + 分档提示音
#
# 用法（由插件调用，一般不用手跑）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File notify-toast.ps1 -Title "标题" -Text "内容" -Kind done
#
# -Kind 决定图标和声音：
#   done      回复完成   -> 柔和提示音
#   attention 需要你操作 -> 消息提示音
#   error     出错       -> 错误提示音
#
# DSH 窗口在前台时不打扰：输出 SUPPRESSED 并直接退出（-Force 可强制弹）。
# -DryRun 只检查判定结果、不弹不响，用于自检。

param(
  [string]$Title = 'DeepSeek Harness',
  [string]$Text = '',
  [ValidateSet('done', 'attention', 'error')]
  [string]$Kind = 'done',
  [switch]$Silent,
  [switch]$Force,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

$soundMap = @{
  # 三档刻意拉开：轻快上行 → 消息叮咚 → 低沉错误
  'done'      = @('chimes.wav', 'Windows Notify System Generic.wav')
  'attention' = @('Windows Notify Messaging.wav', 'Windows Message Nudge.wav')
  'error'     = @('Windows Critical Stop.wav', 'Windows Error.wav')
}

$iconMap = @{
  'done'      = 'Information'
  'attention' = 'Warning'
  'error'     = 'Error'
}

function Resolve-Sound([string]$kind) {
  foreach ($name in $soundMap[$kind]) {
    $full = Join-Path $env:WINDIR ('Media\' + $name)
    if (Test-Path -LiteralPath $full) { return $full }
  }
  return $null
}

# --- 前台窗口判定 ---------------------------------------------------------
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class DshNotifyWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int processId);
}
'@

$foregroundName = ''
try {
  $hwnd = [DshNotifyWin]::GetForegroundWindow()
  $procId = 0
  [void][DshNotifyWin]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  if ($procId -gt 0) { $foregroundName = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName }
} catch {
  $foregroundName = ''
}

$dshInFront = $foregroundName -match 'DeepSeek|deepseek'
$sound = Resolve-Sound $Kind

if ($DryRun) {
  [pscustomobject]@{
    kind          = $Kind
    foreground    = $foregroundName
    dshInFront    = $dshInFront
    sound         = $sound
    soundExists   = [bool]$sound
    silent        = [bool]$Silent
    icon          = $iconMap[$Kind]
  } | ConvertTo-Json -Compress
  exit 0
}

if ($dshInFront -and -not $Force) {
  Write-Output 'SUPPRESSED'
  exit 0
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$tipIcon = 'Info'
if ($Kind -eq 'error') {
  $tipIcon = 'Error'
} elseif ($Kind -eq 'attention') {
  $tipIcon = 'Warning'
}

$notify = New-Object System.Windows.Forms.NotifyIcon
try {
  $notify.Icon = [System.Drawing.SystemIcons]::$($iconMap[$Kind])
  $notify.Visible = $true
  $notify.BalloonTipIcon = $tipIcon
  $notify.BalloonTipTitle = $Title
  $notify.BalloonTipText = $Text
  $notify.ShowBalloonTip(8000)

  if (-not $Silent) {
    if ($sound) {
      $player = New-Object System.Media.SoundPlayer $sound
      $player.Play()
    } else {
      [System.Media.SystemSounds]::Asterisk.Play()
    }
  }

  Start-Sleep -Milliseconds 6000
} finally {
  $notify.Visible = $false
  $notify.Dispose()
}

Write-Output ('SHOWN ' + $Kind)
