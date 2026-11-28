param(
    [switch]$a,
    [switch]$f,
    [switch]$w,
    [switch]$t,
    [switch]$h,
    [switch]$L,
    [switch]$C,
    [string]$O
)

# Get the script's directory
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition

# Import the setup and feature scripts
. "$scriptDir\setup.ps1"
. "$scriptDir\apps.ps1"
. "$scriptDir\web.ps1"
. "$scriptDir\files_and_directories.ps1"
. "$scriptDir\time_manager.ps1"

# Define help function
function Show-Help {
    @"
Help for automation scripts

Modes:
  -a    Apps
  -f    Files & Directories
  -w    Web
  -t    Time Manager
  -h    Help

Actions:
  -L    Open All
  -C    Create
  -O    Open One (takes argument after)

Examples:
  .\script.ps1 -a -L
  .\script.ps1 -f -C
  .\script.ps1 -w -O "https://example.com"
  .\script.ps1 -t
"@
}

# Determine mode
$mode = if ($a) { 'app' }
elseif ($f) { 'fd' }
elseif ($w) { 'web' }
elseif ($t) { 'timeManager' }
elseif ($h) { 'help' }
else { 'default' }

# Determine action
$action = if ($L) { 'openAll' }
elseif ($C) { 'create' }
elseif ($O) { 'openOne' }

$argument = $O

# Dispatcher
switch ($mode) {
    'app' {
        switch ($action) {
            'openAll' { Open-AllApps }
            'create' { Create-AppsList }
            'openOne' {
                if ($argument) { Open-App $argument } else { Write-Host "Missing argument for openOne" }
            }
            default { Write-Host "Invalid action for app"; Show-Help; exit 1 }
        }
    }
    'fd' {
        switch ($action) {
            'openAll' { Open-AllFilesAndDirectories }
            'create' { Create-FileAndDirectoryList }
            'openOne' {
                if ($argument) { Open-FilesAndDirectories $argument } else { Write-Host "Missing argument for openOne" }
            }
            default { Write-Host "Invalid action for fd"; Show-Help; exit 1 }
        }
    }
    'web' {
        switch ($action) {
            'openAll' { Open-AllWebPages }
            'create' { Create-WebPageList }
            'openOne' {
                if ($argument) { Open-WebPage $argument } else { Write-Host "Missing argument for openOne" }
            }
            default { Write-Host "Invalid action for web"; Show-Help; exit 1 }
        }
    }
    'timeManager' {
        Create-Workflow
    }
    'help' {
        Show-Help
    }
    default {
        if (-not $action) {
            Execute-Workflow
        }
        else {
            Write-Host "Invalid or incomplete command-line options."
            Show-Help
            exit 1
        }
    }
}
