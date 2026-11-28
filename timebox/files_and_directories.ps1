# Get the directory of the script
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$fdDir = Join-Path $scriptDir "personal_automation_info\file_and_directory"

# Ensure file_and_directory directory exists
if (-Not (Test-Path $fdDir)) {
    New-Item -ItemType Directory -Path $fdDir -Force | Out-Null
}

# Opens a file or directory in a specified app, or default app
function Open-FilesAndDirectories {
    param (
        [string]$Path,
        [string]$App = $null
    )

    if ([string]::IsNullOrWhiteSpace($App)) {
        Start-Process -FilePath $Path
    }
    else {
        Start-Process -FilePath $App -ArgumentList $Path
    }
}

# Opens all files and directories listed in a user-selected file
function Open-AllFilesAndDirectories {
    $files = Get-ChildItem -Path $fdDir -Filter *.csv -File
    if ($files.Count -eq 0) {
        Write-Host "The file_and_directory directory is empty. Please create a list file first."
        return
    }

    Write-Host "Select a file and directory list to open:"
    for ($i = 0; $i -lt $files.Count; $i++) {
        Write-Host "$($i + 1): $($files[$i].Name)"
    }

    $selection = Read-Host "Enter a number (1-$($files.Count))"
    if ($selection -match '^\d+$' -and $selection -ge 1 -and $selection -le $files.Count) {
        $fdFile = $files[$selection - 1].FullName
    }
    else {
        Write-Host "Invalid selection."
        return
    }

    Import-Csv -Path $fdFile -Header "Path", "App" | ForEach-Object {
        if (-Not [string]::IsNullOrWhiteSpace($_.Path)) {
            Open-FilesAndDirectories -Path $_.Path -App $_.App
            Start-Sleep -Seconds 1
        }
    }
}

# Allows the user to create a list of files/directories to open
function Create-FileAndDirectoryList {
    $fdListFile = Read-Host "Enter the name of your list (omit extension) [file_and_directory_list]"
    if ([string]::IsNullOrWhiteSpace($fdListFile)) {
        $fdListFile = "file_and_directory_list"
    }

    $fullPath = Join-Path $fdDir "$fdListFile.csv"

    if (Test-Path $fullPath) {
        $overwrite = Read-Host "$fdListFile.csv already exists. Overwrite? (y/n)"
        if ($overwrite -ne "y") {
            return
        }
        Clear-Content $fullPath
    }

    do {
        $fdPath = Read-Host "Enter the path to the file or directory (leave blank to quit)"
        if ([string]::IsNullOrWhiteSpace($fdPath)) {
            break
        }

        $fdApp = Read-Host "Enter the app to open it with (or type 'quit' to stop)"
        if ($fdApp -eq "quit") {
            break
        }

        "$fdPath,$fdApp" | Out-File -FilePath $fullPath -Append -Encoding UTF8
    } while ($true)
}
