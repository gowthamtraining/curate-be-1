// src/utils/boltRunner.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';


function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}
function writeFileSafe(rootDir, relPath, content) {
  const full = path.resolve(rootDir, relPath);
  ensureDir(path.dirname(full));
  fs.writeFileSync(full, content, 'utf8');
  console.log(`📄 wrote: ${relPath}`);
}

// ✅ tolerant artifact finder (works even inside ```xml fences, extra text, etc.)
function extractFirstArtifact(text) {
  if (!text) return null;
  const m = /<boltArtifact\b[\s\S]*?<\/boltArtifact>/i.exec(text);
  return m ? m[0] : null;
}

function getAttr(block, attr) {
  const m = new RegExp(`${attr}\\s*=\\s*"([^"]*)"`, 'i').exec(block);
  return m ? m[1] : '';
}
function getInner(block, tag) {
  const start = block.indexOf('>') + 1;
  const end = block.lastIndexOf(`</${tag}>`);
  return start > 0 && end > start ? block.slice(start, end) : '';
}

export async function applyBolt(rawText, targetDir = 'generated-app') {
  const artifact = extractFirstArtifact(rawText);
  if (!artifact) {
    console.warn('⚠️ No <boltArtifact> found. Skipping.');
    return;
  }
  const title = getAttr(artifact, 'title') || 'generated-app';
  const id = getAttr(artifact, 'id') || 'artifact';
  console.log(`🧩 applying: ${title} (${id})`);

  const actionBlocks = [...artifact.matchAll(/<boltAction\b[^>]*>[\s\S]*?<\/boltAction>/gi)].map(m => m[0]);
  if (!actionBlocks.length) {
    console.warn('⚠️ No <boltAction> blocks found. Skipping.');
    return;
  }

  const baseDir = path.resolve(process.cwd(), targetDir);
  ensureDir(baseDir);
  console.log(`📁 base dir: ${baseDir}`);

  for (const action of actionBlocks) {
    const type = getAttr(action, 'type');
    const filePath = getAttr(action, 'filePath');
    const content = getInner(action, 'boltAction');

    if (type === 'file') {
      if (!filePath) { console.warn('⚠️ file action without filePath — skipped.'); continue; }
      writeFileSafe(baseDir, filePath, content);
    } else if (type === 'shell') {
      const raw = (content || '').trim();
      if (!raw) { console.warn('⚠️ shell action without command — skipped.'); continue; }

      // Support multiple lines and `&&` chains
      const parts = raw
        .split('\n')
        .flatMap(l => l.split('&&'))
        .map(s => s.trim())
        .filter(Boolean);

      let cwd = baseDir;
      for (const part of parts) {
        if (/^cd\s+/i.test(part)) {
          const target = part.replace(/^cd\s+/i, '').trim().replace(/^["']|["']$/g, '');
          const nextCwd = path.resolve(cwd, target);
          if (fs.existsSync(nextCwd) && fs.statSync(nextCwd).isDirectory()) {
            cwd = nextCwd;
            console.log(`📁 cd -> ${cwd}`);
          } else {
            console.warn(`⚠️ cd target not found, skipping: ${target} (stays in ${cwd})`);
          }
          continue;
        }
        console.log(`🛠️ ${part}  (cwd=${cwd})`);
        execSync(part, { cwd, stdio: 'inherit', env: process.env, shell: true });
      }
    } else if (type === 'start') {
      // Explicitly ignore start actions (no dev server)
      console.log('🚫 start action ignored (server run disabled).');
      continue;
    } else {
      console.warn(`⚠️ Unknown action type: ${type}`);
    }
  }
}
