import type { Plugin } from "@opencode-ai/plugin"
import { join } from "node:path"

export const RouterdStarter: Plugin = async ({ $, worktree }) => {
  const routerd = join(worktree, "bin", "routerd")
  const log = join(worktree, "data", "routerd.log")
  const web = join(worktree, "web", "dist")

  const ensureRunning = async () => {
    try {
      const running = await $`pgrep -f ${routerd} >/dev/null && echo up || echo down`
      if (running.stdout.toString().trim() === "up") return
      const cmd = 'MINIMALROUTER_PREVIEW_MODE=1 MINIMALROUTER_PREVIEW_HTTP=1 MINIMALROUTER_ALLOW_LOOPBACK_PREVIEW=1 MINIMALROUTER_PREVIEW_LAN=1 MINIMALROUTER_PREVIEW_PORT=8444 MINIMALROUTER_WEB_DIR="$1" nohup "$2" > "$3" 2>&1 &'
      await $`sh -c ${cmd} sh ${web} ${routerd} ${log}`
    } catch {
      // best-effort: never block opencode on routerd failures
    }
  }
  return {
    "server.connected": ensureRunning,
    "session.created": ensureRunning,
  }
}
