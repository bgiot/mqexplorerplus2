# Adds a folder to the PATH in the registry, or removes it. Used by the installer (installer.nsh), because NSIS cuts off
# long texts, which would damage a long PATH. The rest of the PATH stays as it is, with variables such as %USERPROFILE%.
param(
  [Parameter(Mandatory)][ValidateSet('add', 'remove')][string]$Action,
  [Parameter(Mandatory)][string]$Folder,
  # As NSIS calls it: "all" for all users, else the current user.
  [string]$Mode = 'CurrentUser',
  # Another key below HKEY_CURRENT_USER, to try it out.
  [string]$TestKey
)
$ErrorActionPreference = 'Stop'
$options = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
if ($TestKey) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($TestKey) }
elseif ($Mode -eq 'all') { $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Session Manager\Environment', $true) }
else { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }

$exists = $key.GetValueNames() -contains 'Path'
$old = [string]$key.GetValue('Path', '', $options)
$kind = if ($exists) { $key.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
$parts = @($old -split ';')
$others = @($parts | Where-Object { $_.TrimEnd('\') -ne $Folder.TrimEnd('\') })
$new = $old
if ($Action -eq 'add' -and $others.Count -eq $parts.Count) {
  $new = if ($old.TrimEnd(';')) { $old.TrimEnd(';') + ';' + $Folder } else { $Folder }
}
elseif ($Action -eq 'remove' -and $others.Count -lt $parts.Count) { $new = $others -join ';' }

if ($new -cne $old) {
  if ($new) { $key.SetValue('Path', $new, $kind) } else { $key.DeleteValue('Path') }
  # Removing a variable that does not exist changes nothing, but tells running programs that the environment changed.
  if (-not $TestKey) { [Environment]::SetEnvironmentVariable('MQX_NOT_THERE', $null, 'User') }
}
$key.Close()
