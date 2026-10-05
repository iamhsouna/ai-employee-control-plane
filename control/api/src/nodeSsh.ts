import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import { config } from './config.js'

const exec = promisify(execFile)

// Surface a clear error at boot if the key is missing.
if (!fs.existsSync(config.pve.sshKeyPath)) {
  console.warn(`[nodeSsh] ssh key not found at ${config.pve.sshKeyPath}; bind-mount provisioning will fail`)
}

/**
 * Run a shell command on a Proxmox node as root.
 *
 * Used only for operations the API token is not allowed to perform (Proxmox
 * hard-codes a root@pam check for bind mount points and non-nesting feature
 * flags). The public key is authorized on each node.
 */
export async function nodeExec(pveHost: string, command: string): Promise<string> {
  const hostname = new URL(pveHost).hostname
  const args = [
    '-i',
    config.pve.sshKeyPath,
    '-o',
    'StrictHostKeyChecking=no',
    '-o',
    'UserKnownHostsFile=/dev/null',
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=15',
    `${config.pve.sshUser}@${hostname}`,
    command,
  ]
  const { stdout } = await exec('ssh', args, { maxBuffer: 8 * 1024 * 1024 })
  return stdout
}
