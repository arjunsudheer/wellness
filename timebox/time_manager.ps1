$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$timeDir = Join-Path $scriptDir "personal_automation_info\time_manager"

if (-Not (Test-Path $timeDir)) {
    New-Item -ItemType Directory -Path $timeDir -Force | Out-Null
}

# Store temporary files here
$trackerTemp = "$timeDir\time_tracker_temp.txt"
$trackerAdd = "$timeDir\time_tracker_addition.txt"
$muteTracker = "$timeDir\mute_tracker_temp.txt"
$bgInfo = "$timeDir\background_process_info.txt"

function Create-Workflow {
    $fileName = Read-Host "Enter name for your time manager file (omit .csv) [time_manager]"
    if ([string]::IsNullOrWhiteSpace($fileName)) { $fileName = "time_manager" }

    $filePath = Join-Path $timeDir "$fileName.csv"
    if (Test-Path $filePath) {
        $overwrite = Read-Host "$fileName.csv already exists. Overwrite? (y/n)"
        if ($overwrite -ne 'y') { return }
        Clear-Content $filePath
    }

    $addMore = 'y'
    while ($addMore -eq 'y') {
        $stepName = Read-Host "Workflow step name"
        $stepTime = Read-Host "Time for this step (in minutes)"
        if (-not ($stepTime -as [int]) -or [int]$stepTime -le 0) {
            Write-Host "Invalid time."
            return
        }

        $options = @("Open-AllApps", "Open-AllWebPages", "Open-AllFilesAndDirectories", "Done")
        $commands = @()

        do {
            Write-Host "Pick a command to run:"
            for ($i = 0; $i -lt $options.Count; $i++) {
                Write-Host "$($i + 1)) $($options[$i])"
            }
            $choice = Read-Host "Choice number"
            switch ($choice) {
                '1' { $commands += "Open-AllApps" }
                '2' { $commands += "Open-AllWebPages" }
                '3' { $commands += "Open-AllFilesAndDirectories" }
                '4' { break }
                default { Write-Host "Invalid" }
            }
        } while ($choice -ne 4)

        if ($commands.Count -gt 0) {
            "$stepName,$stepTime,$($commands -join ' ')" | Out-File -Append $filePath -Encoding UTF8
        }

        $addMore = Read-Host "Add more workflow steps? (y/n)"
    }
}

function Execute-Workflow {
    $files = Get-ChildItem $timeDir -Filter *.csv
    if ($files.Count -eq 0) {
        Write-Host "No workflows found. Please create one first."
        return
    }

    Write-Host "Choose a workflow file:"
    for ($i = 0; $i -lt $files.Count; $i++) {
        Write-Host "$($i + 1): $($files[$i].Name)"
    }

    $choice = Read-Host "Enter number"
    if (-Not ($choice -as [int]) -or $choice -lt 1 -or $choice -gt $files.Count) {
        Write-Host "Invalid selection."
        return
    }

    $workflowPath = $files[$choice - 1].FullName
    $lines = Get-Content $workflowPath

    foreach ($line in $lines) {
        $parts = $line -split ",", 3
        $stepName = $parts[0]
        $time = [int]$parts[1]
        $commands = $parts[2] -split " "

        Write-Host "`nNow working on '$stepName' for $time minute(s)...`n"

        foreach ($cmd in $commands) {
            & $cmd
        }

        $totalSeconds = $time * 60

        $countdownJob = Start-Job -ArgumentList $totalSeconds, $stepName, $trackerTemp, $trackerAdd, $muteTracker, $bgInfo -ScriptBlock {
            param($Seconds, $StepName, $trackerTemp, $trackerAdd, $muteTracker, $bgInfo)

            $remaining = $Seconds
            Set-Content -Path $muteTracker -Value "false"

            while ($remaining -gt 0) {
                if (Test-Path $trackerAdd) {
                    $additional = Get-Content $trackerAdd
                    Remove-Item $trackerAdd
                    $remaining += [int]$additional
                }

                if ($remaining -eq 300 -or $remaining -eq 60) {
                    $mute = Get-Content $muteTracker
                    if ($mute -eq "false") {
                        if ($remaining -eq 300) {
                            Write-Host "5 minutes left for $StepName."
                        }
                        elseif ($remaining -eq 60) {
                            Write-Host "1 minute left for $StepName."
                        }
                    }
                }

                Set-Content $trackerTemp $remaining
                Start-Sleep -Seconds 1
                $remaining--
            }

            # Clean up temp files from within the job
            foreach ($f in @($trackerTemp, $trackerAdd, $muteTracker, $bgInfo)) {
                if (Test-Path $f) { Remove-Item $f -Force }
            }
        }

        $countdownJob.Id | Out-File $bgInfo
        Request-WorkflowModifications -StepName $stepName
        Wait-Job $countdownJob | Out-Null
        Remove-Job $countdownJob
        Cleanup-WorkflowFiles
    }
}


function Request-WorkflowModifications {
    param ([string]$StepName)
    
    # Wait in case the file has not been saved on the disk yet
    while (-Not (Test-Path $trackerTemp)) {
        Start-Sleep -Seconds 1
    }

    while ((Get-Content $trackerTemp) -gt 0) {
        Write-Host "`nChoose a modification:"
        Write-Host "1) mute"
        Write-Host "2) unmute"
        Write-Host "3) add more time"
        Write-Host "4) show time left"
        Write-Host "5) quit"

        $actionInput = Read-Host "Action"

        if (-Not (Test-Path $trackerTemp)) {
            exit
        }

        switch ($actionInput) {
            '1' { Set-Content $muteTracker "true"; Write-Host "Muted." }
            '2' { Set-Content $muteTracker "false"; Write-Host "Unmuted." }
            '3' {
                $extra = Read-Host "Add how many more minutes?"
                $seconds = [int]$extra * 60
                $current = Get-Content $trackerTemp
                $new = [int]$current + $seconds
                Set-Content $trackerAdd $new
                Write-Host "Added $extra minute(s)."
            }
            '4' {
                $t = Get-Content $trackerTemp
                $min = [math]::Floor($t / 60)
                $sec = $t % 60
                Write-Host "$min minute(s) and $sec second(s) remaining for $StepName."
            }
            '5' {
                Stop-Job -Id (Get-Content $bgInfo)
                Cleanup-WorkflowFiles
            }
            default { Write-Host "Invalid option." }
        }
    }
}

function Cleanup-WorkflowFiles {
    $files = @($trackerTemp, $trackerAdd, $muteTracker, $bgInfo)
    foreach ($f in $files) {
        if (Test-Path $f) { Remove-Item $f -Force }
    }
    exit
}
