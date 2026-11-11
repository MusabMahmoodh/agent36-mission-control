import * as fs from 'fs';
import * as os from 'os';
import { execFile } from 'child_process';
import type { SystemState } from '../shared/types';

/**
 * Machine vitals for the System card: CPU (from os.cpus() deltas), memory, load, disk free for the
 * workspace volume, and the processes coding agents run as (claude, codex, gemini, aider…) with
 * their CPU and memory. In WSL the numbers are the Linux VM's.
 */

const HIST = 40;
const AGENT_PROC = /(^|\/)(claude|codex|gemini|aider|opencode|goose|amp|cursor-agent|copilot)(\s|$)|@anthropic-ai\/claude-code|claude-code\/cli|openai\/codex/i;

const isWsl = () => process.platform === 'linux' && (!!process.env.WSL_DISTRO_NAME || fs.existsSync('/proc/sys/fs/binfmt_misc/WSLInterop'));

/** Where this WSL distro's virtual disk (ext4.vhdx) lives on Windows, asked once through interop. */
function findVhdx(): Promise<string | undefined> {
  const distro = process.env.WSL_DISTRO_NAME;
  if (!distro) return Promise.resolve(undefined);
  const ps =
    "Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss' | ForEach-Object { $p = Get-ItemProperty $_.PSPath; " +
    `if ($p.DistributionName -eq '${distro.replace(/'/g, "''")}') { $p.BasePath } }`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000 }, (err, out) => {
      const base = String(out ?? '').trim().split(/\r?\n/)[0]?.trim().replace(/^\\\\\?\\/, '');
      resolve(err || !base ? undefined : `${base}\\ext4.vhdx`);
    });
  });
}
/** D:\WSL\Ubuntu\ext4.vhdx → /mnt/d/WSL/Ubuntu/ext4.vhdx */
const winToWsl = (p: string) => p.replace(/^([A-Za-z]):\\/, (_m, d: string) => `/mnt/${d.toLowerCase()}/`).replace(/\\/g, '/');

export class SystemMonitor {
  private vhdx?: Promise<string | undefined>;
  private prev = os.cpus();
  private cpuHist: number[] = [];
  private memHist: number[] = [];

  constructor(private root: string | undefined) {}

  private cpu(): number {
    const now = os.cpus();
    let idle = 0;
    let total = 0;
    now.forEach((c, i) => {
      const p = this.prev[i]?.times ?? c.times;
      const t = c.times;
      const d = (k: keyof typeof t) => t[k] - p[k];
      const tot = d('user') + d('nice') + d('sys') + d('idle') + d('irq');
      total += tot;
      idle += d('idle');
    });
    this.prev = now;
    return total > 0 ? Math.max(0, Math.min(100, (1 - idle / total) * 100)) : 0;
  }

  private procs(): Promise<SystemState['procs']> {
    if (process.platform === 'win32') return Promise.resolve([]);
    return new Promise((resolve) => {
      execFile('ps', ['-eo', 'pid=,rss=,pcpu=,etimes=,args='], { maxBuffer: 8 * 1024 * 1024, timeout: 5000 }, (err, out) => {
        if (err) return resolve([]);
        const list: SystemState['procs'] = [];
        for (const line of String(out).split('\n')) {
          const m = line.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/);
          if (!m || !AGENT_PROC.test(m[5])) continue;
          if (/\b(ps|grep)\b/.test(m[5].split(' ')[0])) continue;
          const exe = m[5].split(/\s+/)[0];
          const name = (m[5].match(AGENT_PROC)?.[2] ?? exe.split('/').pop() ?? 'agent').toLowerCase();
          list.push({ pid: Number(m[1]), name, memMB: Math.round(Number(m[2]) / 1024), cpu: Number(m[3]), upSecs: Number(m[4]) });
        }
        resolve(list.sort((a, b) => b.memMB - a.memMB).slice(0, 12));
      });
    });
  }

  async sample(): Promise<SystemState> {
    const cpu = Math.round(this.cpu());
    const total = os.totalmem();
    const used = total - os.freemem();
    // on Linux, "available" memory is the honest number (page cache is reclaimable)
    let usedReal = used;
    if (process.platform === 'linux') {
      try {
        const mi = fs.readFileSync('/proc/meminfo', 'utf8');
        const avail = Number(mi.match(/MemAvailable:\s+(\d+)/)?.[1] ?? 0) * 1024;
        if (avail) usedReal = total - avail;
      } catch {
        /* not available */
      }
    }
    const memPct = Math.round((usedReal / total) * 100);
    this.cpuHist = [...this.cpuHist, cpu].slice(-HIST);
    this.memHist = [...this.memHist, memPct].slice(-HIST);
    let disk: SystemState['disk'];
    try {
      const st = (fs as any).statfsSync?.(this.root ?? os.homedir());
      if (st) disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize };
    } catch {
      /* statfs unsupported */
    }
    // In WSL "/" is a virtual disk (up to 1 TB); the real space is the Windows drive holding its file.
    let hostDisk: SystemState['hostDisk'];
    if (isWsl()) {
      this.vhdx ??= findVhdx();
      const win = await this.vhdx;
      const drive = (win?.match(/^([A-Za-z]):/)?.[1] ?? 'c').toLowerCase();
      try {
        const st = (fs as any).statfsSync?.(`/mnt/${drive}`);
        let vhdxBytes: number | undefined;
        try {
          if (win) vhdxBytes = fs.statSync(winToWsl(win)).size;
        } catch {
          /* not reachable from Linux */
        }
        if (st) hostDisk = { drive: drive.toUpperCase(), free: st.bavail * st.bsize, total: st.blocks * st.bsize, vhdxBytes, vhdxPath: win };
      } catch {
        /* drive not mounted */
      }
    }
    return {
      hostDisk,
      host: os.hostname(),
      platform: `${process.platform === 'linux' && fs.existsSync('/proc/sys/fs/binfmt_misc/WSLInterop') ? 'WSL' : os.type()} · ${os.arch()}`,
      cores: os.cpus().length,
      cpu,
      cpuHist: this.cpuHist,
      memUsed: usedReal,
      memTotal: total,
      memPct,
      memHist: this.memHist,
      load: process.platform === 'win32' ? undefined : os.loadavg().map((x) => Math.round(x * 100) / 100),
      uptime: Math.round(os.uptime()),
      disk,
      procs: await this.procs(),
      extMB: Math.round(process.memoryUsage().rss / 1048576),
    };
  }
}
