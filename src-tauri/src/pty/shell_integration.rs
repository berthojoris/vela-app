use portable_pty::CommandBuilder;

/// Startup script for PowerShell tabs and agent hosts. It must only use core cmdlets and .NET
/// calls: see `configure_shell` for why module lookups are avoided.
const POWERSHELL_INIT: &str = concat!(
    "try { if (-not ${alias:oc} -and -not ${function:oc}) { function global:oc { opencode @args } } } catch {}; ",
    "try { if (-not ${alias:cekupdate} -and -not ${function:cekupdate}) { function global:cekupdate { ",
    "npm outdated -g --depth=0; ",
    "$v = $null; try { $v = (npm view @berthojoris/mcp-mysql-server version 2>$null) } catch {}; ",
    "if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($v)) { $v = 'gagal cek' } else { $v = ([string]$v).Trim() }; ",
    "Write-Output ('registry latest @berthojoris/mcp-mysql-server: ' + $v) } } } catch {}; ",
    "try { if (-not ${alias:updatelib} -and -not ${function:updatelib}) { function global:updatelib { ",
    "Write-Output ''; Write-Output '========================================'; ",
    "Write-Output ' Updating global npm packages...'; Write-Output '========================================'; ",
    "$failed = $false; $needNpm = $false; $mcpUpdated = $false; $pkgs = @(); ",
    "$raw = @(npm outdated -g --depth=0 --json 2>&1); $status = $LASTEXITCODE; ",
    "$text = (($raw | ForEach-Object { [string]$_ }) -join [Environment]::NewLine).Trim(); ",
    "if ($status -gt 1) { Write-Output 'Gagal memeriksa npm outdated:'; Write-Output $text; return }; ",
    "$obj = $null; try { if ([string]::IsNullOrWhiteSpace($text)) { $obj = [pscustomobject]@{} } else { $obj = $text | ConvertFrom-Json } } catch { $obj = $null }; ",
    "if ($null -eq $obj -or $null -ne $obj.PSObject.Properties['error']) { ",
    "Write-Output 'Output npm outdated tidak valid (cek koneksi/registry):'; Write-Output $text; return }; ",
    "$names = @($obj.PSObject.Properties | ForEach-Object { $_.Name }); ",
    "$needNpm = $names -contains 'npm'; $pkgs = @($names | Where-Object { $_ -ne 'npm' }); ",
    "if ($pkgs.Count -gt 0) { foreach ($pkg in $pkgs) { ",
    "Write-Output ''; Write-Output (' npm install -g ' + $pkg + '@latest'); ",
    "npm install -g ($pkg + '@latest'); ",
    "if ($LASTEXITCODE -eq 0) { if ($pkg -eq '@berthojoris/mcp-mysql-server') { $mcpUpdated = $true } } else { $failed = $true } } } ",
    "else { Write-Output 'Semua paket global (selain npm) sudah terbaru.' }; ",
    "if ($needNpm) { Write-Output ''; Write-Output ' npm install -g npm@latest'; npm install -g npm@latest; if ($LASTEXITCODE -ne 0) { $failed = $true } }; ",
    "$mcpver = $null; try { $mcpver = (npm view @berthojoris/mcp-mysql-server version 2>$null) } catch {}; ",
    "if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($mcpver)) { ",
    "$mcpver = ([string]$mcpver).Trim(); $mcpCurrent = ''; ",
    "try { $listText = ((@(npm list -g @berthojoris/mcp-mysql-server --depth=0 --json 2>$null) | ForEach-Object { [string]$_ }) -join [Environment]::NewLine).Trim(); ",
    "if (-not [string]::IsNullOrWhiteSpace($listText)) { $listObj = $listText | ConvertFrom-Json; ",
    "if ($listObj -and $listObj.dependencies) { $dep = $listObj.dependencies.PSObject.Properties['@berthojoris/mcp-mysql-server']; ",
    "if ($dep) { $mcpCurrent = [string]$dep.Value.version } } } } catch {}; ",
    "if ((-not $mcpUpdated) -and ($mcpCurrent -ne $mcpver)) { ",
    "Write-Output ''; Write-Output (' npm install -g @berthojoris/mcp-mysql-server@' + $mcpver); ",
    "npm install -g ('@berthojoris/mcp-mysql-server@' + $mcpver); if ($LASTEXITCODE -ne 0) { $failed = $true } }; ",
    "$npmCache = ''; try { $npmCache = ((@(npm config get cache 2>$null) | ForEach-Object { [string]$_ }) -join '').Trim() } catch {}; ",
    "if (-not [string]::IsNullOrWhiteSpace($npmCache)) { $npxDir = [IO.Path]::Combine($npmCache, '_npx'); ",
    "if ([IO.Directory]::Exists($npxDir)) { foreach ($dir in [IO.Directory]::GetDirectories($npxDir)) { ",
    "if ([IO.Directory]::Exists([IO.Path]::Combine($dir, 'node_modules', '@berthojoris', 'mcp-mysql-server'))) { ",
    "Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue } } } } }; ",
    "Write-Output ''; Write-Output '========================================'; ",
    "Write-Output ' Checking outdated packages...'; Write-Output '========================================'; ",
    "npm outdated -g --depth=0; ",
    "Write-Output ''; Write-Output '========================================'; ",
    "Write-Output ' Environment'; Write-Output '========================================'; ",
    "Write-Output ('Node : ' + (node -v)); Write-Output ('npm  : ' + (npm -v)); ",
    "if (Get-Command pnpm -ErrorAction SilentlyContinue) { Write-Output ('pnpm : ' + (pnpm -v)) }; ",
    "Write-Output ''; if ($failed) { Write-Output ' Selesai dengan error.' } else { Write-Output ' Done.' } } } } catch {}; ",
    "try { if (-not (Get-Module PSReadLine)) { & { ",
    "$best = $null; $bestVersion = [version]'0.0'; ",
    "$roots = if ($PSVersionTable.PSEdition -eq 'Core') { @([IO.Path]::Combine($PSHOME, 'Modules', 'PSReadLine')) } ",
    "else { @([IO.Path]::Combine($env:ProgramFiles, 'WindowsPowerShell', 'Modules', 'PSReadLine'), [IO.Path]::Combine($PSHOME, 'Modules', 'PSReadLine')) }; ",
    "foreach ($root in $roots) { if ([IO.Directory]::Exists($root)) { ",
    "foreach ($file in [IO.Directory]::GetFiles($root, 'PSReadLine.psd1', [IO.SearchOption]::AllDirectories)) { ",
    "$version = [version]'0.0'; [void][version]::TryParse([IO.Path]::GetFileName([IO.Path]::GetDirectoryName($file)), [ref]$version); ",
    "if ($null -eq $best -or $version -gt $bestVersion) { $best = $file; $bestVersion = $version } } } }; ",
    "if ($best) { Import-Module $best -Global -ErrorAction SilentlyContinue } ",
    "else { Import-Module PSReadLine -Global -ErrorAction SilentlyContinue } } }; ",
    "if (Get-Module PSReadLine) { ",
    "Set-PSReadLineKeyHandler -Chord 'Shift+Enter' -Function AddLine -ErrorAction SilentlyContinue; ",
    "Set-PSReadLineKeyHandler -Chord 'Ctrl+Enter' -Function AddLine -ErrorAction SilentlyContinue } } catch {}; ",
);

const POWERSHELL_PROMPT: &str = concat!(
    "$global:__VelaOriginalPrompt = $function:prompt; function global:prompt { ",
    "try { if ($PWD.Provider.Name -eq 'FileSystem') { $p = $PWD.ProviderPath; ",
    "if (-not $p.EndsWith([IO.Path]::DirectorySeparatorChar)) { $p += [IO.Path]::DirectorySeparatorChar }; $u = [uri]$p; ",
    "[Console]::Write(([char]27) + ']7;' + $u.AbsoluteUri + ([char]7)) } } catch {} ; ",
    "if ($global:__VelaOriginalPrompt) { & $global:__VelaOriginalPrompt } else { 'PS ' + $PWD + '> ' } }",
);

pub(super) fn configure_shell(command: &mut CommandBuilder, shell: &str, args: &[String]) {
    let binary = shell
        .replace('\\', "/")
        .rsplit('/')
        .next()
        .unwrap_or(shell)
        .to_ascii_lowercase();
    if matches!(
        binary.as_str(),
        "pwsh" | "pwsh.exe" | "powershell" | "powershell.exe"
    ) {
        command.args(powershell_args(args));
    } else {
        command.args(args);
    }
    if matches!(binary.as_str(), "cmd" | "cmd.exe") {
        command.env(
            "PROMPT",
            format!(
                "$E]7;file:///$P$E\\{}",
                std::env::var("PROMPT").unwrap_or_else(|_| "$P$G".into())
            ),
        );
    } else if matches!(binary.as_str(), "bash" | "bash.exe") {
        let previous = std::env::var("PROMPT_COMMAND").unwrap_or_default();
        // `$PWD` is normally MSYS style (`/c/dir`), but a Windows-native parent can
        // hand bash a `C:/dir` value. That would produce `file://hostC:/dir`, which
        // has no host separator and parses as a bogus UNC path. Normalise to a
        // leading slash so the file URL always separates host from path.
        command.env(
            "PROMPT_COMMAND",
            format!(
                "__vela_pwd=\"$PWD\"; case \"$__vela_pwd\" in [A-Za-z]:*) __vela_pwd=\"/$__vela_pwd\";; esac; printf '\\033]7;file://%s%s\\007' \"${{HOSTNAME:-localhost}}\" \"$__vela_pwd\"; unset __vela_pwd; {previous}"
            ),
        );
    }
}

fn powershell_args(args: &[String]) -> Vec<String> {
    if let Some(index) = args
        .iter()
        .position(|arg| matches!(arg.to_ascii_lowercase().as_str(), "-command" | "-c"))
    {
        if index + 2 == args.len() {
            let mut result = args[..=index].to_vec();
            // Finite -Command launches need directory integration, not an interactive
            // line editor. Avoid loading PSReadLine before commands such as ReadKey.
            let readline = if args[..index]
                .iter()
                .any(|arg| arg.eq_ignore_ascii_case("-NoExit"))
            {
                POWERSHELL_INIT
            } else {
                ""
            };
            result.push(format!(
                "{readline}{POWERSHELL_PROMPT}; {}",
                args[index + 1]
            ));
            return result;
        }
        return args.to_vec();
    }
    if args.iter().all(|arg| {
        !matches!(
            arg.to_ascii_lowercase().as_str(),
            "-command" | "-c" | "-file" | "-f" | "-encodedcommand" | "-enc"
        )
    }) {
        // XTermView sends Shift+Enter as a Win32 Shift+Enter key record. xterm sends
        // Ctrl+J as '\n', which ConPTY reports as Ctrl+Enter (InsertLineAbove).
        // Any by-name module lookup (`Get-Module -ListAvailable`, `Import-Module
        // PSReadLine`, or autoloading a non-core cmdlet such as Set-Alias) probes every
        // PSModulePath entry, and a Documents folder redirected to an unreachable share
        // stalls startup for minutes. Load PSReadLine from its local install path using
        // only core cmdlets and .NET; fall back to a by-name import only if it is absent.
        let mut result = args.to_vec();
        result.extend([
            "-NoExit".into(),
            "-Command".into(),
            format!("{POWERSHELL_INIT}{POWERSHELL_PROMPT}"),
        ]);
        result
    } else {
        args.to_vec()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn agent_commands_receive_prompt_integration_without_changing_permission_flags() {
        let args = vec![
            "-NoExit".into(),
            "-Command".into(),
            "claude --dangerously-skip-permissions".into(),
        ];
        let integrated = powershell_args(&args);
        assert_eq!(&integrated[..2], &args[..2]);
        assert!(integrated[2].starts_with(POWERSHELL_INIT));
        assert!(integrated[2].ends_with("; claude --dangerously-skip-permissions"));
        let plain = vec!["-NoProfile".into(), "-File".into(), "script.ps1".into()];
        assert_eq!(powershell_args(&plain), plain);
        let finite = powershell_args(&[
            "-NoProfile".into(),
            "-Command".into(),
            "Write-Output done".into(),
        ]);
        assert!(finite[2].starts_with(POWERSHELL_PROMPT));
        assert!(!finite[2].contains("Import-Module"));

        let interactive = powershell_args(&["-NoLogo".into()]);
        assert_eq!(interactive[0], "-NoLogo");
        assert_eq!(interactive[1], "-NoExit");
        assert_eq!(interactive[2], "-Command");
        assert!(interactive[3].contains("function global:cekupdate"));
        assert!(interactive[3].contains("function global:updatelib"));
    }
}
