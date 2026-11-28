# Store the directory of this script
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition

# Function to open an app by name
function Open-App {
    param (
        [string]$AppName
    )
    Start-Process $AppName
}

# Function to open all apps listed in a user-specified file
function Open-AllApps {
    $appsDir = Join-Path $scriptDir "personal_automation_info\apps"

    if (-Not (Test-Path $appsDir)) {
        Write-Output "The apps directory does not exist. Please create it first."
        return
    }

    $files = Get-ChildItem -Path $appsDir -File
    if ($files.Count -eq 0) {
        Write-Output "The apps directory is empty. Please create an apps list file first."
        return
    }

    Write-Host "Select the file with your app list:"
    for ($i = 0; $i -lt $files.Count; $i++) {
        Write-Host "$($i + 1): $($files[$i].Name)"
    }

    $selection = Read-Host "Enter a number (1-$($files.Count))"
    if ($selection -match '^\d+$' -and $selection -ge 1 -and $selection -le $files.Count) {
        $appFile = $files[$selection - 1].FullName
    }
    else {
        Write-Output "Invalid selection."
        return
    }

    Get-Content $appFile | ForEach-Object {
        if ($_ -ne "") {
            Open-App $_
            Start-Sleep -Seconds 1
        }
    }
}

# Function to create a new app list file
function Create-AppsList {
    $appsDir = Join-Path $scriptDir "personal_automation_info\apps"
    if (-Not (Test-Path $appsDir)) {
        New-Item -ItemType Directory -Path $appsDir -Force | Out-Null
    }

    $appsListFile = Read-Host "Please enter the name of your apps list file (omit the file extension) [apps_list]"
    if ([string]::IsNullOrWhiteSpace($appsListFile)) {
        $appsListFile = "apps_list"
    }

    $fullPath = Join-Path $appsDir "$appsListFile.txt"

    if (Test-Path $fullPath) {
        $overwrite = Read-Host "$appsListFile.txt already exists. Do you want to overwrite it? (y/n)"
        if ($overwrite -ne 'y') {
            return
        }
        Clear-Content $fullPath
    }

    while ($true) {
        $application = Read-Host "Please enter the name of the app you want to open. Type 'quit' to stop"
        if ($application -eq "quit") {
            break
        }
        if (-Not [string]::IsNullOrWhiteSpace($application)) {
            Add-Content -Path $fullPath -Value $application
        }
    }
}
