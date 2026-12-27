// options-first 命令注册的静态不变量。
//
// 为什么需要它（2026-12-09 真机踩过）：
// 客户端判断「这行是命令还是普通消息」用的是描述符里有没有 `input`
// （dsh-client-ui-commands/src/client/service.ts 的 matchEnter：
//   if (desc.input !== undefined) {...带参也能识别...}
//   if (!bare) return undefined;   ← 没有 input 且带参数，整行被当成消息发出去
// 插件的 handler 能读到 rawInput，但注册时不写 `input`，服务端 accept 照样执行，
// 于是「宿主里命令是好的、客户端却把它当消息」——两边都自证正常，只有真机敲一次才暴露。
//
// 规则：注册块里出现 `.rawInput`，就必须同时出现 `input: {`。
// 注意是静态扫描，不执行插件；改完 index.js 跑 `node check-command-input.mjs`，
// 插件每次热重载也会把 guard=OK / FAIL 写进 .apply-trace.log。

export function checkCommandInputs(source) {
  const fails = [];
  const starts = [];
  const re = /ctx\.commands\.register\s*\(\s*\{/g;
  let m;
  while ((m = re.exec(source)) !== null) starts.push(m.index);
  for (let i = 0; i < starts.length; i += 1) {
    const from = starts[i];
    const to = i + 1 < starts.length ? starts[i + 1] : source.length;
    const block = source.slice(from, to);
    const name = (block.match(/name:\s*'([^']+)'/) || [])[1] || '(anonymous)';
    if (/\.rawInput\b/.test(block) && !/\binput:\s*\{/.test(block)) {
      const line = source.slice(0, from).split('\n').length;
      fails.push({ name, line });
    }
  }
  return fails;
}
