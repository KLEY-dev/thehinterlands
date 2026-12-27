import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { authenticate } from '../../worker/login.js';

export async function checkBackup(page) {
  const cwd = await mkdtemp(join(tmpdir(), 'hlb-'));
  try {
    const bytes = await page.evaluate(async () => {
      const pass = 'disposable test pass';
      const blob = await hlArchive.write(
        pass,
        { 'worlds/Łódź🌲/test': btoa('a'.repeat(65537)) },
        {},
      );
      const rejected = async (password, file) => {
        try {
          await hlArchive.read(password, file);
        } catch {
          return;
        }
        throw Error('Accepted invalid backup');
      };
      await rejected('incorrect password', blob);
      await rejected(pass, blob.slice(0, -1));
      const data = new Uint8Array(await blob.arrayBuffer());
      data[data.length - 1] ^= 1;
      await rejected(pass, new Blob([data]));
      data[data.length - 1] ^= 1;
      return Array.from(data);
    });
    await writeFile(join(cwd, 'browser.hlb'), Buffer.from(bytes));
    execFileSync('javac', [
      '-d',
      cwd,
      'mod/backup/Recovery.java',
      'mod/backup/Archive.java',
      'browser/port/BackupCheck.java',
    ]);
    const id = execFileSync('java', ['-cp', cwd, 'BackupCheck'], {
      cwd,
      encoding: 'utf8',
    });
    const data = await readFile(join(cwd, 'android.hlb'));
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)));
    const packet = await page.evaluate(
      async ({ bytes, nonce }) => {
        const pass = 'disposable test pass';
        const restored = await hlArchive.read(
          pass,
          new Blob([Uint8Array.from(bytes)]),
        );
        if (atob(restored.files['worlds/Łódź🌲/test']) !== 'a'.repeat(65537))
          throw Error('Bad Android save');
        hlSaves.account = restored.account;
        const again = await hlArchive.write(pass, restored.files, {});
        const { account } = await hlArchive.read(pass, again);
        if (String(account) !== String(restored.account))
          throw Error('Recovery key changed');
        // Feed the actual Cloud adapter a local challenge without opening a socket.
        return new Promise((resolve, reject) => {
          window.WebSocket = class {
            constructor() {
              queueMicrotask(() => {
                this.onmessage({ data: 'Login\n' + JSON.stringify({ nonce }) });
                hlCloud.send(
                  'Login\n' + JSON.stringify({ profile: { name: 'Transfer' } }),
                );
              });
            }
            send(message) {
              resolve(JSON.parse(message.split('\n')[1]));
            }
            close() {
              reject(Error('Login failed'));
            }
          };
          hlCloud.open('', false);
        });
      },
      { bytes: Array.from(data), nonce },
    );
    assert.equal(
      authenticate(
        { nonce: Buffer.from(nonce), deadline: Date.now() + 5000 },
        packet,
      ),
      id,
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
