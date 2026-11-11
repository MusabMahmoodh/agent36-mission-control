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

export class SystemMonitor {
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
    return {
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
