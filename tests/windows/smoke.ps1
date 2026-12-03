# Run in a disposable, interactive Windows user session with no existing GFC installation.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Fixture,
    [Parameter(Mandatory)][string]$LogDirectory
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
$script:app = $null
$script:window = $null
$root = Join-Path ([IO.Path]::GetTempPath()) ("gfc-smoke-" + [guid]::NewGuid())
$installDir = Join-Path $root 'Installed GFC'
$cliDir = Join-Path $root 'Fixture tools'
$cli = Join-Path $cliDir 'gfc-fixture.exe'
$config = Join-Path $root 'test configuration.txt'
$token = [guid]::NewGuid().ToString('N')
$expected = "GFC_SMOKE_OK $token"
$profileName = "Smoke $token"
$oldData = $env:WEBVIEW2_USER_DATA_FOLDER
$oldArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS

function Wait-For([scriptblock]$Probe, [string]$Label) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ($script:app -and $script:app.HasExited) { throw "GFC exited while waiting for $Label" }
        try { $result = & $Probe; if ($result) { return $result } }
        catch [System.Windows.Automation.ElementNotAvailableException] {}
        Start-Sleep -Milliseconds 200
    } while ($timer.Elapsed.TotalSeconds -lt 30)
    throw "Timed out waiting for $Label"
}
function Find-Control([string]$Type, [string]$Name, [switch]$Prefix) {
    $condition = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::$Type)
    foreach ($el in $script:window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition)) {
        $label = $el.Current.Name
        if (($label -ceq $Name -or ($Prefix -and $label.StartsWith($Name))) -and $el.Current.IsEnabled) { return $el }
    }
}
function Press([string]$Name, [switch]$Prefix) {
    $button = Wait-For { Find-Control Button $Name -Prefix:$Prefix } "button $Name"
    $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function Enter-Text([string]$Name, [string]$Text) {
    $edit = Wait-For { Find-Control Edit $Name } "field $Name"
    $edit.SetFocus()
    [Windows.Forms.Clipboard]::SetText($Text)
    [Windows.Forms.SendKeys]::SendWait('^a')
    [Windows.Forms.SendKeys]::SendWait('^v')
    Wait-For { $edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -ceq $Text } "value of $Name" | Out-Null
}
function Attach-Window {
    $script:window = Wait-For {
        $script:app.Refresh()
        if ($script:app.MainWindowHandle -ne [IntPtr]::Zero) {
            [Windows.Automation.AutomationElement]::FromHandle($script:app.MainWindowHandle)
        }
    } 'installed desktop window'
    Wait-For { Find-Control Edit 'Executable name or absolute path' } 'studio' | Out-Null
}
function Launch {
    $script:app = Start-Process -FilePath (Join-Path $installDir 'gfc.exe') -PassThru
    Attach-Window
}
function Close-App {
    if ($script:app -and !$script:app.HasExited) {
        $null = $script:app.CloseMainWindow()
        if (!$script:app.WaitForExit(8000)) {
            & taskkill.exe /PID $script:app.Id /T /F | Out-Null
            if (!$script:app.WaitForExit(5000)) { throw "GFC did not close" }
        }
    }
    $script:app = $null
    $script:window = $null
}
function Check-Output {
    Press 'Run command'
    Wait-For {
        $nodes = $script:window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
        foreach ($node in $nodes) {
            if ($node.Current.Name.Contains($expected)) { return $true }
            $pattern = $null
            if ($node.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern, [ref]$pattern) -and
                $pattern.DocumentRange.GetText(8192).Contains($expected)) { return $true }
        }
        return $false
    } 'captured fixture output' | Out-Null
}
function Run-Installer([string]$File, [string]$Arguments) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru
    if (!$process.WaitForExit(150000)) {
        & taskkill.exe /PID $process.Id /T /F | Out-Null
        throw "Installer timed out"
    }
    if ($process.ExitCode -ne 0) { throw "Installer exited with $($process.ExitCode)" }
}

$null = New-Item -ItemType Directory -Force -Path $cliDir,$LogDirectory
Start-Transcript -Path (Join-Path $LogDirectory 'installed-app.log') -Force | Out-Null
try {
    Copy-Item -LiteralPath $Fixture -Destination $cli
    [IO.File]::WriteAllText($config,$token)
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $root 'WebView2 smoke profile'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--force-renderer-accessibility'
    Run-Installer $Installer "/S /D=$installDir"
    Write-Host "Installed unsigned NSIS package into the test directory."
    Launch
    Enter-Text 'Executable name or absolute path' $cli
    Press 'Inspect help'
    Enter-Text '--config' $config
    Check-Output
    Press 'Save profile'
    Enter-Text 'Profile name' $profileName
    $remember = Wait-For { Find-Control CheckBox 'Remember reviewed non-secret values' -Prefix } 'local defaults checkbox'
    $remember.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
    Press 'Save'
    Press 'Saved profiles' -Prefix
    Wait-For { Find-Control Button 'Open' } 'saved profile' | Out-Null
    Close-App
    Launch
    Press 'Saved profiles' -Prefix
    Press 'Open'
    Press 'Inspect help'
    Check-Output
    $profiles = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'dev.khayal.gfc/Profiles'
    $savedFile = Join-Path $profiles ("GFC-" + $profileName + ".gfc")
    $external = Join-Path $root 'External document.gfc'
    Copy-Item -LiteralPath $savedFile -Destination $external
    $before = @(Get-ChildItem -LiteralPath $profiles -Filter '*.gfc').Count
    foreach ($cold in @($false,$true)) {
        if ($cold) { Close-App }
        Invoke-Item -LiteralPath $external
        if ($cold) {
            $script:app = Wait-For {
                Get-Process -Name gfc -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $installDir 'gfc.exe') } | Select-Object -First 1
            } 'associated GFC process'
            Attach-Window
        }
        Wait-For { Find-Control Button 'Save to Library' } 'externally opened form' | Out-Null
        $field = Wait-For { Find-Control Edit '--config' } 'config default before inspection'
        if ($field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -cne $config) { throw 'Offline config default changed' }
        if (Find-Control Button 'Run command') { throw 'Run was enabled before inspection' }
        if (@(Get-ChildItem -LiteralPath $profiles -Filter '*.gfc').Count -ne $before) { throw 'External document was saved implicitly' }
    }
    Write-Host "PASS: cold and warm .gfc document association opened an offline form."
    Write-Host "PASS: installed GFC inspected a native CLI, passed a config path containing spaces, captured its output and reopened the saved profile after restart."
} catch {
    if ($script:window) {
        try {
            $script:window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
                ForEach-Object { "$($_.Current.ControlType.ProgrammaticName) $($_.Current.Name)" } |
                Out-File (Join-Path $LogDirectory 'ui-tree.txt')
        } catch { Write-Warning "Could not capture the UI tree." }
    }
    throw
} finally {
    try {
        Close-App
        if ($savedFile -and (Test-Path -LiteralPath $savedFile)) { Remove-Item -LiteralPath $savedFile }
        $uninstall = Join-Path $installDir 'uninstall.exe'
        if (Test-Path -LiteralPath $uninstall) { Run-Installer $uninstall "/S _?=$installDir" }
    } finally {
        $env:WEBVIEW2_USER_DATA_FOLDER = $oldData
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $oldArgs
        Stop-Transcript | Out-Null
        Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Continue
    }
}
