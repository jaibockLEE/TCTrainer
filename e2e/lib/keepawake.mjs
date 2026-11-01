// Windows "connected standby" (idle timeout / lid) suspends or kills the headless Chrome mid-run, which shows up
// as "Attempted to use detached Frame" / "Connection closed". For the life of this process, tell Windows the
// system is in use (SetThreadExecutionState). No-op elsewhere. The helper exits when this process does.
import { spawn } from 'node:child_process'

export function keepAwake() {
  if (process.platform !== 'win32') return () => {}
  const ps = `Add-Type -Namespace W -Name P -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
while ($true) { [void][W.P]::SetThreadExecutionState(0x80000003); [Console]::Out.WriteLine('.'); Start-Sleep -Seconds 20 }`
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
  child.on('error', () => {})
  child.stdin.on('error', () => {})
  const stop = () => { try { child.kill() } catch { /* already gone */ } }
  process.on('exit', stop)
  return stop
}
