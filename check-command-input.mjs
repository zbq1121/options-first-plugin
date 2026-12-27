// node check-command-input.mjs — 检查 index.js 里每个读 rawInput 的命令是否带了 input.hint。
// 退出码 0 = 全过；1 = 有漏（会列出命令名和行号）。
import { readFileSync } from 'node:fs';
import { checkCommandInputs } from './guards.js';

const file = new URL('./index.js', import.meta.url);
const fails = checkCommandInputs(readFileSync(file, 'utf8'));
if (fails.length) {
  console.error(`CHECK fail ${fails.length} 条读 rawInput 却没带 input：`);
  for (const f of fails) console.error(`  - ${f.name}  (index.js:${f.line})`);
  process.exit(1);
}
console.log('CHECK ok 所有读 rawInput 的命令都带了 input.hint');
