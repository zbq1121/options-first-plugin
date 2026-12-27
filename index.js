// @local/options-first — Host half.
// Toggle/status/level commands + dynamic system-prompt section.
// hmr-check 2026-11-01：验证 cordis.patch.yml 的 hmr root 是否让保存即重载。
// v4（2026-11-01）：伙伴说「频率有点低了」，六刀一起下——
//   ① 删掉「只弹真岔路 / 比漏问更烦人」这类抑制语，总纲改成「默认先弹」；
//   ② 白名单砍到两条（纯闲聊与问事实、他明说别问）；
//   ③ 硬指标：每个实质需求至少一页；
//   ④ 弹页计数可见（stats.json，插件只读、agent 自己写）；
//   ⑤ /options-first level light|mid|heavy 强度档，默认 heavy；
//   ⑥ B 档取消「直接做」的口子，小活也先给 2~3 个确认。
//
// 命令注册不变量（2026-12-09 真机踩过）：handler 读 rawInput 就必须带 input.hint。
// 漏了 input，客户端 matchEnter 会把「/cmd args」整行当普通消息发出去；宿主 accept
// 仍能执行，所以只看服务端会全绿。改完跑 `node check-command-input.mjs`；
// 热重载 trace 里也有 guard=OK/FAIL。
//
// Per-session state: $DSH_HOME/options-first/state.json
// Choice history:    <plugin dir>/history.json（理由见下面 PLUGIN_DIR 那段）
// Page counter:      <plugin dir>/stats.json（agent 写、插件读）

import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync, readdirSync } from 'node:fs';
import { checkCommandInputs } from './guards.js';

export const inject = ['commands', 'systemPrompt', 'tools', 'webServer'];

// 选项数量按场合分开定。v2 里 5~8 / 2~5 /「弹两三个」三种口径混着用，
// 同一个数在不同段落指不同的事，读的人只能猜。
const CLARIFY_MAX = 4; // 澄清页
const GENRE_MIN = 5;
const GENRE_MAX = 7; // 品类页
const QUICK_MIN = 4;
const QUICK_MAX = 5; // 小活档
const DIR_MIN = 5;
const DIR_MAX = 8;
const EXTRA = 3; // 方向页里的额外分支（靠 label 前缀「额外·」露出来）
const DECISION_MIN = 4;
const DECISION_MAX = 6; // 执行中岔路

const HISTORY_MAX = 12; // 文件里留多少条
const HISTORY_INJECT = 6; // 每轮注入多少条

// 强度档：light 只有大活弹；mid 连小活也弹一页；heavy 每个实质需求至少一页。
const LEVELS = ['light', 'mid', 'heavy'];
const LEVEL_ALIAS = {
  light: 'light',
  l: 'light',
  '轻': 'light',
  1: 'light',
  mid: 'mid',
  m: 'mid',
  '中': 'mid',
  2: 'mid',
  heavy: 'heavy',
  h: 'heavy',
  '重': 'heavy',
  3: 'heavy',
};
// 2026-11-01 伙伴「频率有点低了」→ 默认就按最勤的那档来，他嫌烦自己 /options-first level light。
const DEFAULT_LEVEL = 'heavy';

const DATA_DIR = process.env.DSH_HOME
  ? join(process.env.DSH_HOME, 'options-first')
  : join(homedir(), '.dsh', 'options-first');
const STATE_FILE = join(DATA_DIR, 'state.json');

// 历史放插件目录（源码在工作区内，agent 自己写得进来）。
// $DSH_HOME 落盘要提权——每弹一次页就要点一次允许，那个摩擦没法忍。
// 放在源码旁边，路径随插件走，写的时候不用猜。
let PLUGIN_DIR = '';
try {
  PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
} catch (err) {
  PLUGIN_DIR = '';
}
const HISTORY_FILE = PLUGIN_DIR
  ? join(PLUGIN_DIR, 'history.json')
  : join(DATA_DIR, 'history.json');
const STATS_FILE = PLUGIN_DIR
  ? join(PLUGIN_DIR, 'stats.json')
  : join(DATA_DIR, 'stats.json');
// 模板跟 history 一样放插件目录：他和我也能直接改文件，改完下次 apply 就读到。
const TEMPLATE_FILE = PLUGIN_DIR
  ? join(PLUGIN_DIR, 'templates.json')
  : join(DATA_DIR, 'templates.json');

// ===== 意图导航（2026-11-22 并入）=====
// 抄的是 intent-navigator-dsh 里真值钱的两条，不是它的全套：
//   ① brief 带 revision —— 改了 +1，旧授权因为版本号对不上自动作废，不靠我记着；
//   ② 破坏性操作要显式声明一次，其余全放行。
// 伙伴原话：「大部分我都看不懂只要不乱删东西乱改文件其余的都交给我了」。
// 原版把它做成「白名单 + 默认拒绝」，那是反的：白名单里写的是 read_file/search_files，
// 本机根本没有这两个工具名，装上去连读文件都会被挡死。闸门只该拦「删」和「覆盖」。
const INTENT_DIR = PLUGIN_DIR
  ? join(PLUGIN_DIR, 'sessions')
  : join(DATA_DIR, 'sessions');

// 一条需求的完整链路。unseen → diagnosing → clarifying → brief_ready
// → awaiting_authorization → authorized → done；任何时候可以 cancelled。
const INTENT_STAGES = [
  'unseen',
  'diagnosing',
  'clarifying',
  'brief_ready',
  'awaiting_authorization',
  'authorized',
  'done',
  'cancelled',
];

// brief 六个字段跟原版一致，一个都不少——少一个就变成「我大概记得他要什么」。
const BRIEF_FIELDS = ['goal', 'included', 'excluded', 'deliverables', 'acceptance', 'unresolved'];

// 破坏性模式。只认「会毁东西」的写法，不认「会改东西」的写法——
// 改文件是我每天的活，全拦就没法干活了。
const DESTRUCTIVE_PATTERNS = [
  { re: /\brm\s+(?:-[a-zA-Z]*[rf][a-zA-Z]*\s+)+/i, why: 'rm -r/-f' },
  { re: /\brmdir\s+\/s/i, why: 'rmdir /s' },
  { re: /\b(del|erase)\s+[^\s|&;]*\s*\/(?:[a-z]*[sf][a-z]*)/i, why: 'del /s 或 /f' },
  { re: /remove-item[^\n|&;]*-recurse/i, why: 'Remove-Item -Recurse' },
  { re: /\bformat\s+[a-z]:/i, why: 'format 分区' },
  { re: /\bmkfs(\.|\s)/i, why: 'mkfs' },
  { re: /git\s+(?:clean\s+-[a-z]*f|reset\s+--hard)/i, why: 'git 丢弃改动' },
  { re: /\bdrop\s+(?:table|database|schema)\b/i, why: 'DROP' },
  { re: /\btruncate\s+-s\s*0\b/i, why: 'truncate 清空' },
  { re: />\s*\/dev\/sd[a-z]/i, why: '写裸设备' },
];

// 安全区：临时目录、备份文件、插件自己的 sessions。删这些是日常清场，不该拦。
const SAFE_PATH_HINTS = [
  '\\tmp\\',
  '/tmp/',
  '\\temp\\',
  '.bak',
  '\\node_modules\\.cache\\',
  '\\options-first-plugin\\sessions\\',
];

function intentFileKey(key) {
  return String(key || '__global__').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function intentFile(key) {
  return join(INTENT_DIR, `${intentFileKey(key)}.json`);
}

// ===== 提问存档（2026-12-07 伙伴：「另加一个保存功能，把提问内容和设定内容存下来」）=====
// 挂载点：tools/pre-execute 先落 pending，tools/post-execute 再把它改成 answered。
// 中断（他直接发新消息打断 turn）时 post-execute 可能根本不跑——那就停在 pending，
// 正好是伙伴要的「中断留 pending、下次可重弹」。写盘失败不影响工具本身。
const ASK_DIR = PLUGIN_DIR ? join(PLUGIN_DIR, '..', 'asks') : join(DATA_DIR, 'asks');

function askJsonFile(key) {
  return join(ASK_DIR, `${intentFileKey(key)}.json`);
}

function askMdFile(key) {
  return join(ASK_DIR, `${intentFileKey(key)}.md`);
}

function readAskStore(key) {
  const empty = { version: 1, session: key, updatedAt: null, asks: [] };
  try {
    const file = askJsonFile(key);
    if (!existsSync(file)) return empty;
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || !Array.isArray(raw.asks)) return empty;
    return raw;
  } catch (err) {
    return empty;
  }
}

function normalizeAskQuestion(q) {
  const out = { id: String((q && q.id) || ''), question: String((q && q.question) || '') };
  if (q && q.header !== undefined) out.header = String(q.header);
  if (q && Array.isArray(q.options)) {
    out.options = q.options.map((o) => {
      const item = { label: String((o && o.label) || '') };
      if (o && o.description !== undefined) item.description = String(o.description);
      return item;
    });
  }
  if (q && q.multi_select !== undefined) out.multi_select = Boolean(q.multi_select);
  return out;
}

function normalizeAskAnswer(a) {
  const out = {
    id: String((a && a.id) || ''),
    selected: Array.isArray(a && a.selected) ? a.selected.map(String) : [],
  };
  if (a && a.custom !== undefined) out.custom = String(a.custom);
  return out;
}

function askStatusLabel(status) {
  if (status === 'answered') return '已答';
  if (status === 'error') return '出错/中断';
  if (status === 'timed_out') return '超时';
  return '等待中';
}

function renderAskMarkdown(key, store) {
  const lines = [`# 提问存档 · ${key}`, ''];
  lines.push(`更新时间：${store.updatedAt || '—'}`, '');
  if (!store.asks.length) {
    lines.push('（还没有弹过页）', '');
    return lines.join('\n');
  }
  store.asks.forEach((rec, i) => {
    lines.push(`## ${i + 1}. ${String(rec.askedAt || '').slice(0, 19).replace('T', ' ')} · ${askStatusLabel(rec.status)}`, '');
    (rec.questions || []).forEach((q, qi) => {
      const head = q.header ? `**[${q.header}]** ` : '';
      lines.push(`${head}${qi + 1}. ${q.question}`);
      (q.options || []).forEach((o) => {
        lines.push(`   - ${o.label}${o.description ? `：${o.description}` : ''}`);
      });
      const ans = (rec.answers || []).find((a) => a.id === q.id);
      if (ans) {
        const picked = ans.selected.length ? ans.selected.join('、') : '（未选）';
        lines.push(`   > 答：${picked}${ans.custom ? `；补充：${ans.custom}` : ''}`);
      }
      lines.push('');
    });
    if (rec.error) lines.push(`> 中断/错误：${rec.error}`, '');
    if (rec.intent && rec.intent.goal) lines.push(`> 当时的 brief：${rec.intent.goal}`, '');
  });
  return lines.join('\n');
}

function writeAskStore(key, store) {
  try {
    if (!existsSync(ASK_DIR)) mkdirSync(ASK_DIR, { recursive: true });
    writeFileSync(askJsonFile(key), JSON.stringify(store, null, 2), 'utf8');
    writeFileSync(askMdFile(key), renderAskMarkdown(key, store), 'utf8');
  } catch (err) {
    // 存档失败不影响提问本身
  }
}

function recordAskStart(exec) {
  if (!exec || exec.name !== 'ask_user_question') return;
  const key = keyOf(exec.agent);
  const callId = String(exec.callId || '');
  const args = exec.arguments || {};
  const now = new Date().toISOString();
  const store = readAskStore(key);
  const rec = {
    callId,
    askedAt: now,
    status: 'pending',
    timeout: args.timeout === undefined ? null : args.timeout,
    questions: Array.isArray(args.questions) ? args.questions.map(normalizeAskQuestion) : [],
    answers: null,
    error: null,
    intent: (() => {
      try {
        const it = loadIntent(key);
        return it && it.brief ? it.brief : null;
      } catch (err) {
        return null;
      }
    })(),
  };
  const existing = store.asks.find((a) => a.callId === callId);
  if (existing) Object.assign(existing, rec);
  else store.asks.push(rec);
  store.updatedAt = now;
  writeAskStore(key, store);
}

function resultText(result) {
  try {
    const chunks = result && Array.isArray(result.content) ? result.content : [];
    return chunks.map((c) => (c && c.text !== undefined ? String(c.text) : '')).join('');
  } catch (err) {
    return '';
  }
}

function parseResultValue(result) {
  try {
    if (result && result.value !== undefined && result.value !== null) return result.value;
    const text = resultText(result);
    if (!text) return null;
    return JSON.parse(text);
  } catch (err) {
    return null;
  }
}

function recordAskEnd(exec, result) {
  if (!exec || exec.name !== 'ask_user_question') return;
  const key = keyOf(exec.agent);
  const callId = String(exec.callId || '');
  const store = readAskStore(key);
  const rec = store.asks.find((a) => a.callId === callId);
  if (!rec) return; // 没有先落 pending 就不追（正常不会发生）
  const now = new Date().toISOString();
  if (result && result.isError) {
    rec.status = 'error';
    rec.error = String((result.error && result.error.message) || resultText(result) || 'unknown');
  } else {
    const value = parseResultValue(result);
    if (value && value.pending === true) {
      rec.status = 'pending';
      rec.pendingMessage = value.message ? String(value.message) : null;
    } else if (value && Array.isArray(value.answers)) {
      rec.status = 'answered';
      rec.answers = value.answers.map(normalizeAskAnswer);
      rec.answeredAt = now;
    }
  }
  store.updatedAt = now;
  writeAskStore(key, store);
}

function loadIntent(key) {
  const file = intentFile(key);
  try {
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    return raw;
  } catch (err) {
    return null;
  }
}

function saveIntent(key, record) {
  try {
    if (!existsSync(INTENT_DIR)) mkdirSync(INTENT_DIR, { recursive: true });
    writeFileSync(intentFile(key), JSON.stringify(record, null, 2), 'utf8');
    return true;
  } catch (err) {
    return false;
  }
}

function intentDigest(key) {
  const rec = loadIntent(key);
  if (!rec) return '【意图导航】本会话还没有 brief。';
  const brief = rec.brief || null;
  const rev = brief ? brief.revision : 0;
  const auth = rec.authorization || null;
  const authText = auth
    ? brief && auth.briefRevision === rev
      ? `已授权（r${auth.briefRevision}${auth.at ? ' · ' + String(auth.at).slice(5, 16) : ''}）`
      : '授权已失效（brief 改过了）'
    : '未授权';
  const head = `【意图导航】stage=${rec.stage || 'unseen'} · revision=r${rev} · ${authText}`;
  if (!brief) return head;
  const g = brief.goal ? `目标：${brief.goal}` : '目标：（还空着）';
  const un = Array.isArray(brief.unresolved) && brief.unresolved.length
    ? ` · 未定：${brief.unresolved.join('；')}`
    : '';
  return `${head}\n${g}${un}`;
}

// 闸门判定：返回 null = 放行，返回 {why} = 拦。
// 斜杠归一：上面那组 hint 是 Windows 写法（\tmp\、\temp\），
// 但 MSYS bash 里命令全是正斜杠（/tmp/x），不归一就永远匹配不上——
// 结果连「删自己临时目录里的东西」都要他点头，闸门就成了纯噪音。
function inSafeZone(cmd) {
  const norm = String(cmd).replace(/\\/g, '/').toLowerCase();
  return SAFE_PATH_HINTS.some((hint) => {
    const h = String(hint).replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
    if (!h) return false;
    // 前面补一个斜杠，避免 'tmp' 这种裸词误伤 /tmpest 之类
    const asDir = h.startsWith('/') ? h : '/' + h;
    return (
      norm.includes(asDir + '/') ||
      norm.includes(asDir + ' ') ||
      norm.endsWith(asDir)
    );
  });
}

function checkDestructive(exec) {
  if (!exec || exec.name !== 'ops_bash') return null;
  const args = exec.arguments || {};
  const cmd = typeof args.command === 'string' ? args.command : '';
  if (!cmd) return null;
  // 闸门自己能关：设置页里关掉就是真关掉，不只是不提示。
  if (!getGate(keyOf(exec.agent))) return null;
  // 显式放行标记：跟他说过、他也点了头，才加这个。
  if (/#opt-force\b/i.test(cmd)) return null;
  if (inSafeZone(cmd)) return null;
  for (const rule of DESTRUCTIVE_PATTERNS) {
    if (rule.re.test(cmd)) return { why: rule.why };
  }
  return null;
}

// ── brief 读写：revision 累加与授权失效放在代码里，不靠人记 ────────────
// 抄的是 intent-navigator 唯一值钱的那一条：brief 一改，旧授权就得作废。
// 那边靠模型自己填 kind，这边靠「整份重写、authorization 一律不带」硬保证。
function asList(v, fallback) {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
  if (typeof v === 'string' && v.trim()) {
    return v
      .split(/[\n;；]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  return fallback;
}

function asText(v, fallback) {
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function writeBrief(key, input, stage) {
  const prev = loadIntent(key) || {};
  const old = prev.brief && typeof prev.brief === 'object' ? prev.brief : {};
  const revision = (Number(old.revision) || 0) + 1;
  const brief = {
    revision,
    goal: asText(input.goal, old.goal || ''),
    included: asList(input.included, old.included || []),
    excluded: asList(input.excluded, old.excluded || []),
    deliverables: asList(input.deliverables, old.deliverables || []),
    acceptance: asList(input.acceptance, old.acceptance || []),
    unresolved: asList(input.unresolved, old.unresolved || []),
    updatedAt: new Date().toISOString(),
  };
  // 改过 brief 之后，授权已经作废了，stage 却还停在 authorized 就是自相矛盾——
  // 所以「放过行」的态一律回落 brief_ready，让状态和 authorized 这个事实对得上。
  const carried = INTENT_STAGES.includes(prev.stage) ? prev.stage : 'brief_ready';
  const record = {
    stage: INTENT_STAGES.includes(stage)
      ? stage
      : carried === 'authorized' || carried === 'done'
        ? 'brief_ready'
        : carried,
    brief,
  };
  saveIntent(key, record);
  return record;
}

function writeAuthorization(key, revision, note) {
  const rec = loadIntent(key);
  if (!rec || !rec.brief) return { ok: false, why: '还没有 brief，先写 brief 再授权。' };
  const cur = Number(rec.brief.revision) || 0;
  const asked = revision === undefined || revision === null || revision === '' ? null : Number(revision);
  if (asked !== null && asked !== cur) {
    return { ok: false, why: `revision 对不上：他要放行的是 r${asked}，brief 现在是 r${cur}。改过的 brief 要重新授权。` };
  }
  rec.authorization = {
    briefRevision: cur,
    at: new Date().toISOString(),
    note: asText(note, null),
  };
  rec.stage = 'authorized';
  saveIntent(key, rec);
  return { ok: true, revision: cur };
}

// 界面要的全部内容都在这一份里：状态 + brief 六个字段。
// 做成一份是因为界面每发一条命令，对话里就会留一行记录——
// 悬停一次发一次，鼠标划几下就把对话刷满了。所以：一次取全，悬停只读内存。
function intentPayload(key) {
  const empty = {
    revision: 0,
    stage: 'unseen',
    authorized: false,
    enabled: getEnabled(key),
    goal: '',
    included: [],
    excluded: [],
    deliverables: [],
    acceptance: [],
    unresolved: [],
    updatedAt: '',
  };
  const rec = loadIntent(key);
  if (!rec || !rec.brief) return empty;
  const b = rec.brief;
  const rev = Number(b.revision) || 0;
  const list = (v) => (Array.isArray(v) ? v.map((x) => String(x)) : []);
  return {
    revision: rev,
    stage: rec.stage || 'unseen',
    authorized: Boolean(
      rec.authorization && Number(rec.authorization.briefRevision) === rev,
    ),
    enabled: getEnabled(key),
    goal: typeof b.goal === 'string' ? b.goal : '',
    included: list(b.included),
    excluded: list(b.excluded),
    deliverables: list(b.deliverables),
    acceptance: list(b.acceptance),
    unresolved: list(b.unresolved),
    updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : '',
  };
}

// 面板一次要的全在这儿：brief 那十项 + 全局/本会话配置 + 弹页数 + 最近几条历史。
// 界面挂载时只跑一条命令就是这个——每多跑一条，对话流里就多一行回显。
function panelPayload(key) {
  const row = readStats().sessions[key] || {};
  return Object.assign(intentPayload(key), {
    global: {
      enabled: Boolean(state.default),
      level: state.defaultLevel,
      gate: Boolean(state.gate),
    },
    session: {
      key,
      enabled: getEnabled(key),
      level: getLevel(key),
      gate: getGate(key),
      isOverride: {
        enabled: key !== '__global__' && state.projects[key] !== undefined,
        level: key !== '__global__' && state.levels[key] !== undefined,
        gate: key !== '__global__' && state.gates[key] !== undefined,
      },
    },
    // 设置页从右键打开时直接吃这份数据、不再发命令，所以模板也在这儿给全；
    // 少给一次，面板上就少一行「选项模板」。
    activeTemplate: getTemplate(key),
    templateIds: Object.keys(readTemplates().templates),
    templateList: Object.keys(readTemplates().templates).map((id) => ({
      id,
      label: (readTemplates().templates[id] || {}).label || id,
    })),
    pages: Number(row.pages) || 0,
    lastAt: typeof row.lastAt === 'string' ? row.lastAt : '',
    history: readHistory()
      .slice(-HISTORY_INJECT)
      .map((e) => ({
        genre: typeof e.genre === 'string' ? e.genre : '',
        title: typeof e.title === 'string' ? e.title : '',
        picked: Array.isArray(e.picked) ? e.picked.map(String).slice(0, 3) : [],
        at: typeof e.at === 'string' ? e.at : '',
      })),
  });
}

// 清空本会话的 brief。设置页上那个「清空」按的就是这一条。
// 删文件、不写空字段——写空字段也是一份 brief，revision 还会往下走，等于没清。
function clearIntent(key) {
  const file = intentFile(key);
  try {
    if (existsSync(file)) unlinkSync(file);
    return true;
  } catch (err) {
    return false;
  }
}

// 宿主包在 DSH 的模块图里，插件目录下没有 node_modules，所以动态 import + 兜底：
// 拿不到就静默降级（规则里仍能手写 JSON），绝不让插件本身崩掉。
// 工具注册是静默降级的，静默就等于看不见。每次加载写一行，成没成一读就知道。
function logTool(line) {
  try {
    const dir = PLUGIN_DIR || DATA_DIR;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'intent-tools.log'), `${new Date().toISOString()} ${line}\n`, {
      flag: 'a',
    });
  } catch (err) {
    // 日志写不了不影响功能。
  }
}


// 工具定义直接照宿主 registry 的 ToolDefinition 手写，不再 import @deepseek-ai/dsh-tools：
// 插件目录没有 node_modules，动态 import 实测拿不到（intent-tools.log 里是 ERR_MODULE_NOT_FOUND），
// 而 register() 只要求 { name, description, parameters, output:{schema, render}, execute }。
function registerIntentTools(ctx) {
  ctx.inject(['tools'], (sctx) => {
    const defs = [
      {
        name: 'options_intent_show',
        description:
          '看本会话的意图导航状态：stage、brief 的 revision、授权是否还有效、brief 六个字段。没有 brief 时返回空对象。',
        parameters: { type: 'object', additionalProperties: false, properties: {} },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              stage: { type: 'string' },
              revision: { type: 'number' },
              authorized: { type: 'boolean' },
              digest: { type: 'string' },
            },
            required: ['stage', 'revision', 'authorized', 'digest'],
          },
          render(args, value) {
            return [{ type: 'text', text: String(value && value.digest ? value.digest : '') }];
          },
        },
        async execute(args, exec) {
          const key = keyOf(exec && exec.agent);
          const rec = loadIntent(key) || {};
          const brief = rec.brief || null;
          const rev = brief ? Number(brief.revision) || 0 : 0;
          const auth = rec.authorization || null;
          const ok = !!(auth && brief && Number(auth.briefRevision) === rev);
          return {
            stage: String(rec.stage || 'unseen'),
            revision: rev,
            authorized: ok,
            digest: intentDigest(key),
          };
        },
      },
      {
        name: 'options_intent_brief',
        description:
          '写/改本会话的任务说明（brief）。每次写入 revision 自动 +1，旧授权随之失效——这一步由代码保证，不靠记忆。没给的字段保留上一次的值。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            goal: { type: 'string', description: '一句话目标' },
            included: { type: 'string', description: '要做的，多条用换行或分号隔开' },
            excluded: { type: 'string', description: '明确不做的' },
            deliverables: { type: 'string', description: '交什么' },
            acceptance: { type: 'string', description: '怎么算成了' },
            unresolved: { type: 'string', description: '还没定的' },
            stage: { type: 'string', description: '目标状态，默认沿用或 brief_ready' },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              stage: { type: 'string' },
              revision: { type: 'number' },
              digest: { type: 'string' },
            },
            required: ['stage', 'revision', 'digest'],
          },
          render(args, value) {
            return [
              {
                type: 'text',
                text: `brief 已写入 · revision ${value.revision} · 旧授权已失效\n${value.digest}`,
              },
            ];
          },
        },
        async execute(args, exec) {
          const key = keyOf(exec && exec.agent);
          const rec = writeBrief(key, args || {}, args && args.stage);
          return {
            stage: String(rec.stage),
            revision: Number(rec.brief.revision) || 0,
            digest: intentDigest(key),
          };
        },
      },
      {
        name: 'options_intent_authorize',
        description:
          '记录他已经放行这份 brief。必须传 brief 当前的 revision；对不上就拒绝——brief 改过就得重新要授权。他没有明确说过放行，不要调这个。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            revision: {
              type: 'number',
              description: '他要放行的 brief revision（options_intent_show 里的 revision）',
            },
            note: { type: 'string', description: '他的原话或一句备注' },
          },
          required: ['revision'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ok: { type: 'boolean' },
              revision: { type: 'number' },
              reason: { type: 'string' },
            },
            required: ['ok', 'revision', 'reason'],
          },
          render(args, value) {
            return [
              {
                type: 'text',
                text: value.ok
                  ? `已授权 r${value.revision}`
                  : `没授权：${String(value.reason || '')}`,
              },
            ];
          },
        },
        async execute(args, exec) {
          const key = keyOf(exec && exec.agent);
          const r = writeAuthorization(key, args && args.revision, args && args.note);
          return r.ok
            ? { ok: true, revision: Number(r.revision) || 0, reason: '' }
            : { ok: false, revision: 0, reason: String(r.why || '授权失败') };
        },
      },
      {
        name: 'options_question',
        description:
          '在「问题式追问」面板里向用户提一轮问题（可一次多题、选项数不限、每题可多选，用户也能自己打字）。工具会阻塞等用户答完或点【停下】：返回 status=answered（带每题 selected 与 custom 以及全部回答摘要 digest），或 status=stopped（他点了停下），开关关闭时返回 status=disabled。提问用这个工具，不要用 ask_user_question。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string', description: '这一轮的短标题（可选）' },
            questions: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: { type: 'string' },
                  question: { type: 'string' },
                  multi: { type: 'boolean' },
                  allowCustom: { type: 'boolean' },
                  options: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        label: { type: 'string' },
                        description: { type: 'string' },
                      },
                      required: ['label'],
                    },
                  },
                },
                required: ['question'],
              },
            },
          },
          required: ['questions'],
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              status: { type: 'string' },
              digest: { type: 'string' },
              answers: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string' },
                    question: { type: 'string' },
                    multi: { type: 'boolean' },
                    selected: { type: 'array', items: { type: 'string' } },
                    custom: { type: 'string' },
                  },
                  required: ['id', 'question', 'multi', 'selected', 'custom'],
                },
              },
            },
            required: ['status', 'digest'],
          },
          render: (args, value) => [{ type: 'text', text: String((value && value.digest) || '') }],
        },
        async execute(args, exec) {
          const key = keyOf(exec && exec.agent);
          if (!getEnabled(key)) {
            return {
              status: 'disabled',
              digest: '「问题式追问」开关现在是关的：改用普通对话问他，或直接处理。',
            };
          }
          const res = await askQuestions(key, args && args.title, args && args.questions, exec && exec.signal);
          const out = { status: String(res.status || 'error'), digest: String(res.digest || '') };
          if (Array.isArray(res.answers)) out.answers = res.answers;
          return out;
        },
      },
    ];
    for (const def of defs) {
      try {
        sctx.tools.register(def);
        logTool(`tool: ok ${def.name}`);
      } catch (err) {
        // 单个工具注册失败不影响别的，也不影响闸门与命令
        logTool(`tool: FAIL ${def.name} ${err?.message || err}`);
      }
    }
  });
}

// ===== 问题式追问（2026-12-19）=====
// 伙伴把「弹一页选项卡片」改成了：问题一轮轮问下去，他可以在面板里选、自己打字，
// 直到他点【停下】，我再总结全部回答、给评论与可深挖方向、列可执行的方案卡片。
// 宿主侧的数据通路：工具 options_question 把一轮问题挂进 questionHub 并等 Promise；
// 插件自建的问题面板通过 /options-first/api/*（同源 HTTP，不写会话记录）取题、交答案、点停下。
const QUESTION_API = '/options-first/api';
const STOP_ARM_MS = 3 * 60 * 1000;
const QUESTION_TIMEOUT_MS = 30 * 60 * 1000;
const STOP_DIGEST = '【他点了停下】立刻停止追问，不要再调用 options_question。现在总结目前为止所有问题的回答：①列出他定下的每一条；②给出你的评论；③指出你认为还可以再深度讨论的方向（可附问题/选项）；④把要做的事拆成一张张可执行的方案卡片（做什么、产出什么、依赖哪条、怎么验收、彼此怎么配合），等他点头再执行。';

const questionHub = (() => {
  const map = new Map();
  const slot = (key) => {
    let s = map.get(key);
    if (!s) {
      s = { pending: null, stopArmedUntil: 0, seq: 0 };
      map.set(key, s);
    }
    return s;
  };
  const pub = (p) => (p ? { id: p.id, title: p.title, questions: p.questions, askedAt: p.askedAt } : null);
  return {
    _slot(key) {
      return slot(key);
    },
    state(key) {
      const s = slot(key);
      return { ok: true, pending: pub(s.pending), stopArmed: Date.now() < s.stopArmedUntil };
    },
    answer(key, id, rawAnswers) {
      const s = slot(key);
      const p = s.pending;
      if (!p || (id && p.id !== id)) {
        return { ok: false, error: '这一轮问题已经结束或已被新的提问替换' };
      }
      const arr = Array.isArray(rawAnswers) ? rawAnswers : [];
      const byId = new Map();
      for (const a of arr) {
        if (a && typeof a === 'object') byId.set(String(a.id || a.questionId || ''), a);
      }
      const answers = p.questions.map((q) => {
        const a = byId.get(q.id) || {};
        const sel = Array.isArray(a.selected) ? a.selected.map(String) : [];
        const allowed = new Set(q.options.map((o) => o.label));
        const selected = q.options.length ? sel.filter((x) => allowed.has(x)) : sel;
        const custom = typeof a.custom === 'string' ? a.custom.trim() : typeof a.text === 'string' ? a.text.trim() : '';
        return { id: q.id, question: q.question, multi: q.multi, selected, custom };
      });
      s.pending = null;
      p.resolve({ status: 'answered', answers, digest: answersDigest(answers, p.title) });
      return { ok: true };
    },
    stop(key, id) {
      const s = slot(key);
      if (s.pending) {
        if (id && s.pending.id !== id) return { ok: false, error: '这一轮已经变了，请看一眼面板再点' };
        const p = s.pending;
        s.pending = null;
        s.stopArmedUntil = 0;
        p.resolve({ status: 'stopped', answers: [], digest: STOP_DIGEST });
        return { ok: true, stopped: 'pending' };
      }
      s.stopArmedUntil = Date.now() + STOP_ARM_MS;
      return { ok: true, stopped: 'armed' };
    },
  };
})();

function normalizeQuestions(raw) {
  const src = Array.isArray(raw) ? raw : [];
  const out = [];
  const used = new Set();
  src.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const qtext = String(item.question || item.title || item.label || item.text || '').trim();
    if (!qtext) return;
    let id = String(item.id || `q${idx + 1}`).trim() || `q${idx + 1}`;
    while (used.has(id)) id = `${id}_${idx + 1}`;
    used.add(id);
    const multi = item.multi === true || item.multi_select === true || item.multiple === true;
    const rawOpts = Array.isArray(item.options) ? item.options : [];
    const options = [];
    const seenLabel = new Set();
    for (const o of rawOpts) {
      const label = String(typeof o === 'string' ? o : (o && (o.label || o.title || o.text)) || '').trim();
      if (!label || seenLabel.has(label)) continue;
      seenLabel.add(label);
      const description = String((o && typeof o === 'object' && (o.description || o.desc)) || '').trim();
      options.push({ label, description });
    }
    const allowCustom = item.allowCustom !== false && item.allow_custom !== false;
    out.push({ id, question: qtext, multi, options, allowCustom });
  });
  return out;
}

function answersDigest(answers, title) {
  const lines = [`【用户回答${title ? ' · ' + title : ''}】`];
  answers.forEach((a, i) => {
    lines.push(`${i + 1}. ${a.question}`);
    const parts = [];
    if (a.selected.length) parts.push((a.multi ? '勾选：' : '选了：') + a.selected.join('、'));
    if (a.custom) parts.push('自己说：' + a.custom);
    lines.push(parts.length ? '   ' + parts.join('；') : '   （这题他没选也没写）');
  });
  lines.push('——读他的实际回答接着追问；问够了就往下一步走。');
  return lines.join('\n');
}

function bumpQuestionStats(key) {
  try {
    const cur = readStats();
    const prev = cur.sessions[key] || {};
    cur.sessions[key] = { pages: (Number(prev.pages) || 0) + 1, lastAt: new Date().toISOString() };
    mkdirSync(dirname(STATS_FILE), { recursive: true });
    writeFileSync(STATS_FILE, JSON.stringify(cur, null, 2), 'utf8');
  } catch (err) {
    logTool(`stats: FAIL ${err?.message || err}`);
  }
}

function askQuestions(key, rawTitle, rawQuestions, signal) {
  const list = normalizeQuestions(rawQuestions);
  if (!list.length) {
    return Promise.resolve({ status: 'error', answers: [], digest: 'options_question 至少要有一道有题目文字的问题。' });
  }
  const slot = questionHub._slot(key);
  if (slot.pending) {
    try {
      slot.pending.resolve({ status: 'cancelled', answers: [], digest: '这一轮被新的提问取代了。' });
    } catch (err) {}
    slot.pending = null;
  }
  if (Date.now() < slot.stopArmedUntil) {
    slot.stopArmedUntil = 0;
    return Promise.resolve({ status: 'stopped', answers: [], digest: STOP_DIGEST });
  }
  bumpQuestionStats(key);
  const id = `q${Date.now().toString(36)}-${++slot.seq}`;
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (result) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (signal && typeof signal.removeEventListener === 'function') {
        try { signal.removeEventListener('abort', onAbort); } catch (err) {}
      }
      if (slot.pending && slot.pending.id === id) slot.pending = null;
      resolve(result);
    };
    const onAbort = () => finish({ status: 'aborted', answers: [], digest: '（这轮提问被中断了）' });
    if (signal && typeof signal.addEventListener === 'function') {
      if (signal.aborted) return finish({ status: 'aborted', answers: [], digest: '（这轮提问被中断了）' });
      signal.addEventListener('abort', onAbort, { once: true });
    }
    timer = setTimeout(
      () => finish({ status: 'timeout', answers: [], digest: '（等太久没有人回答，这轮提问关了。）' }),
      QUESTION_TIMEOUT_MS,
    );
    if (timer && typeof timer.unref === 'function') timer.unref();
    slot.pending = {
      id,
      key,
      title: String(rawTitle || '').trim(),
      questions: list,
      askedAt: Date.now(),
      resolve: finish,
    };
  });
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 512 * 1024) return;
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (err) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function makeQuestionApi() {
  return async (req, res) => {
    const send = (status, obj) => {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.end(JSON.stringify(obj));
    };
    try {
      const url = new URL(String(req.url || '/'), 'http://options-first.local');
      const sub = url.pathname.startsWith(QUESTION_API) ? url.pathname.slice(QUESTION_API.length) : url.pathname;
      const method = String(req.method || 'GET').toUpperCase();
      if (method === 'GET' && (sub === '/state' || sub === '/pending')) {
        const key = url.searchParams.get('session') || '';
        if (!key) return send(400, { ok: false, error: '缺 session' });
        return send(200, questionHub.state(key));
      }
      if (method === 'POST' && (sub === '/answer' || sub === '/stop')) {
        const body = await readJsonBody(req);
        const key = String(body.session || body.key || '');
        if (!key) return send(400, { ok: false, error: '缺 session' });
        if (!getEnabled(key)) return send(409, { ok: false, error: '本会话的「选项」开关是关的' });
        if (sub === '/answer') return send(200, questionHub.answer(key, String(body.id || ''), body.answers));
        return send(200, questionHub.stop(key, String(body.id || '')));
      }
      return send(404, { ok: false, error: '没有这个接口' });
    } catch (err) {
      return send(500, { ok: false, error: String((err && err.message) || err) });
    }
  };
}

// v2：老版本 default 是 false —— 新窗口不在 projects 里就静默回退成「没装」，
// 用户感觉「改了也不弹」多半是这个。加载时一次性迁移成默认开，之后 /options-first off 照常生效。
// v3：加了每会话强度档。旧文件没有 defaultLevel/levels，迁移时按 DEFAULT_LEVEL 补齐。
// v4：加了闸门开关（gate/gates）。关掉之后「删东西」不再被挡——这一项单独留个开关，
// 是因为有人就是想要它别管；默认开着。
const STATE_VERSION = 4;

let state = {
  version: STATE_VERSION,
  default: true,
  defaultLevel: DEFAULT_LEVEL,
  gate: true,
  projects: {},
  levels: {},
  gates: {},
  templates: {},
  templateDefault: '',
};

function loadState() {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    if (existsSync(STATE_FILE)) {
      const parsed = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
      const version = Number(parsed.version) || 1;
      state = {
        version: STATE_VERSION,
        default: version < 2 ? true : Boolean(parsed.default),
        defaultLevel: LEVELS.includes(parsed.defaultLevel)
          ? parsed.defaultLevel
          : DEFAULT_LEVEL,
        gate: parsed.gate === undefined ? true : Boolean(parsed.gate),
        projects:
          parsed.projects && typeof parsed.projects === 'object'
            ? parsed.projects
            : {},
        levels:
          parsed.levels && typeof parsed.levels === 'object'
            ? parsed.levels
            : {},
        gates:
          parsed.gates && typeof parsed.gates === 'object' ? parsed.gates : {},
        templates:
          parsed.templates && typeof parsed.templates === 'object'
            ? parsed.templates
            : {},
        templateDefault:
          typeof parsed.templateDefault === 'string' ? parsed.templateDefault : '',
      };
      if (version < STATE_VERSION) saveState();
    } else {
      saveState();
    }
  } catch (err) {
    state = {
      version: STATE_VERSION,
      default: true,
      defaultLevel: DEFAULT_LEVEL,
      gate: true,
      projects: {},
      levels: {},
      gates: {},
      templates: {},
      templateDefault: '',
    };
  }
}

function saveState() {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(state), 'utf8');
  } catch (err) {
    // best-effort persistence
  }
}

function keyOf(agent) {
  const id = agent && agent.id;
  return typeof id === 'string' && id.length > 0 ? id : '__global__';
}

function getEnabled(key) {
  if (key === '__global__') return state.default;
  const v = state.projects[key];
  return v === undefined ? state.default : Boolean(v);
}

function setEnabled(key, value) {
  if (key === '__global__') state.default = Boolean(value);
  else state.projects[key] = Boolean(value);
  saveState();
}

function getLevel(key) {
  const v = key === '__global__' ? undefined : state.levels[key];
  const name = LEVELS.includes(v) ? v : state.defaultLevel;
  return LEVELS.includes(name) ? name : DEFAULT_LEVEL;
}

function setLevel(key, value) {
  if (!LEVELS.includes(value)) return false;
  if (key === '__global__') state.defaultLevel = value;
  else state.levels[key] = value;
  saveState();
  return true;
}

// 闸门跟开关、强度一样走两层：全局默认 + 本会话覆盖（undefined = 跟随全局）。
function getGate(key) {
  if (key === '__global__') return Boolean(state.gate);
  const v = state.gates[key];
  return v === undefined ? Boolean(state.gate) : Boolean(v);
}

function setGate(key, value) {
  if (key === '__global__') state.gate = Boolean(value);
  else state.gates[key] = Boolean(value);
  saveState();
}

// ---- 弹页历史（只读，写由 agent 自己按提示词去写）----
function readHistory() {
  try {
    if (!existsSync(HISTORY_FILE)) return [];
    const parsed = JSON.parse(readFileSync(HISTORY_FILE, 'utf8'));
    const entries = Array.isArray(parsed && parsed.entries) ? parsed.entries : [];
    return entries
      .filter((e) => e && typeof e.genre === 'string' && e.genre.length > 0)
      .slice(-HISTORY_MAX);
  } catch (err) {
    return [];
  }
}

// 压成一行注入，没历史就一个字都不占。
function historyDigest() {
  const recent = readHistory().slice(-HISTORY_INJECT);
  if (recent.length === 0) return '';
  const parts = recent.map((e) => {
    const when = typeof e.at === 'string' ? e.at.slice(5, 10) : '';
    const picked = Array.isArray(e.picked) ? e.picked.slice(0, 3).join('/') : '';
    const title = typeof e.title === 'string' ? e.title : '';
    return [
      e.genre,
      title,
      picked ? `→${picked}` : '',
      when ? `(${when})` : '',
    ].join(' ');
  });
  return `【弹页历史·最近 ${parts.length} 条】${parts.join('｜')}`;
}

// ---- 弹页计数（只读）----
// 一张页都没记过的时候这里什么都不显示；一旦有了数，「频率低不低」就不用猜了。
function readStats() {
  try {
    if (!existsSync(STATS_FILE)) return { version: 1, sessions: {} };
    const parsed = JSON.parse(readFileSync(STATS_FILE, 'utf8'));
    return {
      version: 1,
      sessions:
        parsed && typeof parsed.sessions === 'object' && parsed.sessions
          ? parsed.sessions
          : {},
    };
  } catch (err) {
    return { version: 1, sessions: {} };
  }
}

function fmtAgo(at) {
  const t = Date.parse(at);
  if (Number.isNaN(t)) return '';
  const mins = Math.floor((Date.now() - t) / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

function statsDigest(key) {
  const row = readStats().sessions[key] || {};
  const pages = Number(row.pages) || 0;
  const ago = row.lastAt ? fmtAgo(row.lastAt) : '';
  const head = pages > 0
    ? `【弹页计数·本会话】已弹 ${pages} 页${ago ? `｜上次 ${ago}` : ''}`
    : '【弹页计数·本会话】还没弹过页';
  return `${head}｜key：${key}`;
}

// 品类 → 发散维度。改这张表就能换掉「所有需求都按做游戏发散」这个毛病。
const GENRES = [
  ['tech', '工具/脚本/自动化', '实现路线｜依赖与权限｜失败模式与兜底｜验证方式｜体量'],
  ['feature', '新功能/产品', '谁用、解决什么｜核心机制｜边界与非目标｜交互形态｜体量'],
  ['content', '写作/文案/讲稿', '读者与场景｜语气｜结构｜长度｜信息密度'],
  ['visual', '图像/界面/造型', '风格锚点｜构图与光影｜参考物｜尺寸与用途｜留不留手改余地'],
  ['game', '游戏/互动', '玩法核心｜视角｜节奏与难度｜题材｜体量'],
  ['research', '调研/分析/资料', '问题边界｜证据来源｜对照与基线｜结论形态｜可复现性'],
  ['ops', '环境/配置/运维', '改什么｜影响面与回滚｜验证判据｜要谁动手'],
];

// ===== 选项模板（2026-12-09 伙伴：「再上一个可以自动批量套用预设的选项模板」）=====
// 一个模板 = 一页问完的整套题目（游戏类型、参考、画风、背景设定、流程…），
// 套上之后第一页直接照它出，不用每次现发散。文件在插件目录，谁都能改。
function readTemplates() {
  try {
    if (!existsSync(TEMPLATE_FILE)) return { version: 1, templates: {} };
    const parsed = JSON.parse(readFileSync(TEMPLATE_FILE, 'utf8'));
    const t = parsed && parsed.templates;
    return {
      version: Number(parsed && parsed.version) || 1,
      templates: t && typeof t === 'object' ? t : {},
    };
  } catch (err) {
    return { version: 1, templates: {} };
  }
}

function getTemplate(key) {
  const id = key === '__global__' ? state.templateDefault : state.templates[key];
  return typeof id === 'string' && id ? id : '';
}

function setTemplate(key, id) {
  if (key === '__global__') state.templateDefault = id || '';
  else if (id) state.templates[key] = id;
  else delete state.templates[key];
  saveState();
}

// 套了模板就把这一页的题目原文摆进提示词——发散是我的本事，跑偏也是。
function templatePromptBlock(key) {
  const id = getTemplate(key);
  if (!id) return '';
  const tpl = readTemplates().templates[id];
  if (!tpl) return '';
  const qs = Array.isArray(tpl.questions) ? tpl.questions : [];
  if (!qs.length) return '';
  const lines = [
    '',
    `模板 · 已套用「${tpl.label || id}」（${id}）`,
    '   · 这个需求的第一轮照模板出，不要自己另发散：模板里的每一条各作一个 question，放进同一次 options_question 调用（都可答，不截断）。',
    '   · options 照抄模板的 label 与 description，「（推荐）」原样保留；他改主意、或模板没覆盖到的岔路，下一轮照常发散。',
  ];
  qs.forEach((q, i) => {
    const opts = (Array.isArray(q.options) ? q.options : [])
      .map((o) => (typeof o === 'string' ? o : o && o.label))
      .filter(Boolean)
      .join(' / ');
    lines.push(`   ${i + 1}) ${q.title || `第${i + 1}题`}${q.multi ? '（可多选）' : ''}：${opts}`);
  });
  return lines.join('\n');
}

function buildPrompt(key, level) {
  const digest = historyDigest();
  const stats = statsDigest(key);
  const isLight = level === 'light';
  const isHeavy = level === 'heavy';
  const levelLabel = isLight ? '轻' : isHeavy ? '重' : '中';

  const lines = [`【问题式追问】开启 · 强度：${levelLabel}`];

  if (isLight) {
    lines.push('怎么问：要设计、要选路线的活得先问明白，明显的小事可以直接做。');
  } else if (isHeavy) {
    lines.push('怎么问：每个实质需求都先用问题把方向问出来——「我熟」「一句话能答清」「上次刚问过」都不算省掉的理由。能免的只有白名单那两条。');
  } else {
    lines.push('怎么问：多数需求先问一轮；只有明显的小事（改个错字、挪个偏移）可以直接做。');
  }

  lines.push(
    '',
    '0. 怎么问 · 问题式追问面板',
    '   · 用工具 options_question 提问（一次调用按顺序一问一问地出）。不要再用 ask_user_question。',
    '   · 每个问题都可以给选项（推荐排第一，label 末尾写「（推荐）」，description 写取舍 + 大概多久看到东西）；不想给选项就只写问题。',
    '   · 单选还是多选按题目本身定：挑路线、选档用单选（multi=false）；留哪几条、要哪些用多选（multi=true）。',
    '   · 题数与选项数不设上限，但每道题要短到一眼能读完；label 一句话说清楚。想清楚要问什么再调用。',
    '   · 他可以在面板里选，也可以每题下面「我自己说」输入自己的答案；allowCustom 默认开着。',
    '   · 工具调用会阻塞，等用户答完（status=answered）或点【停下】（status=stopped）。',
    '   · status=answered：读每题 selected 与 custom（digest 里有完整中文摘要），按他的实际回答接着追问下一轮、或者往下做。',
    '   · status=stopped：立刻停止追问，不要再调用 options_question；按 digest 的要求总结全部回答、给评论与可深挖方向、列可执行的方案卡片等他点头。',
    '   · status=disabled：本会话开关关着，改用普通对话问或直接做。',
    '',
    '0.5 每轮之前先过一遍',
    '   · 先找信号再问：先抓他这句话真正的信号——动词是什么、对象是哪个、卡在哪——再决定问什么。别先全量硬读，也别拿同一页去轰。',
    '   · 任务卡三问：要什么／手上有什么／卡在哪。goal、included、unresolved 填不出来，说明该先补问，不是该先动手。',
    '   · 用联系看：选项不是并列的——每个选项标清它接哪一步、影响什么；别让两个看着不冲突、选完打架。',
    '   · 判断留给人：方向和最后满不满意由他定；推荐排第一，但总留一条退路（他可以自己说）。',
    '',
    '1. 问什么 · 按需发散，不套固定页',
    '   · 指代不明（「优化那个插件」说不出是哪个）→ 第一问只问清对象，给 2~4 个候选，问完再往下问。',
    '   · 大活（要设计 / 要选路线 / 要交付东西）：先把品类和方向问出来再动手；可以参考这些维度发散：',
    ...GENRES.map(([name, label, axes]) => `     ${name} ${label} —— ${axes}`),
    `   · 方向问题按该品类维度发散 ${DIR_MIN}~${DIR_MAX} 个候选；其中 ${EXTRA} 个是「额外分支」（基于这次需求 + 沾边的过往项目，没沾边别硬套），label 前面加「额外·」。`,
    `   · 日常快速确认：${QUICK_MIN}~${QUICK_MAX} 个选项足够，不硬凑。`,
    '   · 问题里要的事实（路径、版本、跑不跑得通、有没有现成的）自己查完再问；把「我不知道」抛给他，等于把自己的活推给他。',
    '   · 依赖别的未决答案的问题放到下一轮；现在这一轮只问他此刻答得了的。',
    '',
    '2. 问完一轮之后 · 重算 frontier',
    '   · 一轮答完就重算：哪些还开着、哪些被这轮答案解锁了。frontier 空了（没有还没定、又没被挡住的）才动手——别带着没问过的假设往下做。',
    '   · 已经清楚就跳过，别硬凑问题；他没答完，不许越过那轮往下做。',
    '',
    '3. 执行中照样问',
    `   · 出现多条可行路线要挑一条、他的话两种读法都说得通、交付是主观质量（声音、文案、界面、造型）→ 当场用 options_question 问，不要自己拍板（给 ${DECISION_MIN}~${DECISION_MAX} 个选项）。`,
    '   · 能免的只有白名单那两条（纯闲聊与问事实；他明说「你定/随便/直接做/别问」）；其余一律先问。同一件事不重复问，不同岔路照问。',
    '',
    '4. 记忆 · 同类需求第二次起沿用',
    '   · 历史里同品类有记录时，方向那一问的第一项固定是「沿用上次那组（把具体项列出来）」，其余照常发散；他选沿用就跳过细化直接干。',
    `   · 他拍板之后，把这次选择记进历史，一条就够：读 ${HISTORY_FILE} → 往 entries 末尾加 {"genre":"tech","title":"八个字以内的需求名","picked":["方向A","方向B"],"at":"2026-11-01T13:40"} → 整文件写回，只留最近 12 条。别写成坏 JSON。`,
  );

  if (!isLight) {
    lines.push(
      '',
      '5. 硬指标 · 频率下限',
      '   · 每个实质需求至少问过一轮（options_question 调过一次就算数）。没问过就动手＝违规。',
      '   · 交付类的东西（文件、图、声音、长文）先给版本再问，别交一个成品等他挑刺。',
    );
  }

  lines.push(
    '',
    '6. 计数 · 自动',
    '   · 每调用一次 options_question，工具已自动把本会话的弹页计数 +1（不用你改 stats.json）。',
    '',
    '7. 意图导航 · 说清楚再动手（brief 与授权分开）',
    `   · 每个实质需求落一份 brief，写到 ${join(INTENT_DIR, '<会话 key>.json')}——key 就是计数用的那个。六个字段一个别省：goal（一句话目标）｜included（要做的）｜excluded（明确不做的）｜deliverables（交什么）｜acceptance（怎么算成了）｜unresolved（还没定的）。问出来的答案填进去，别只留在脑子里。`,
    '   · brief 每改一次 revision +1，同时把 authorization 整段删掉——旧授权因为版本号对不上自动失效，这件事靠文件，不靠我记着。',
    '   · 快速通过（fast_pass）四个条件必须同时满足：信息充分、方案唯一、风险低、他原话已经明确授权执行。缺一条就别自作主张往下冲。',
    '   · 破坏性操作闸门：rm -rf / del /s / Remove-Item -Recurse / format / mkfs / git reset --hard / DROP 会被挡一次。挡了就说清楚删什么、为什么删、能不能恢复；他点头之后在命令末尾加 #opt-force 重试。临时目录、.bak、sessions 这些安全区不挡。',
    '   · brief 别手写 JSON：写用工具 options_intent_brief（revision 自动 +1、旧授权自动失效，这一步由代码保证，不靠我记着）；要看用 options_intent_show；他放行用 options_intent_authorize 并传当前 revision。工具没注册上时才退回手写文件。',
  );

  const tplBlock = templatePromptBlock(key);
  if (tplBlock) lines.push(tplBlock);

  if (digest) lines.push('', digest);
  lines.push('', stats);
  return lines.join('\n');
}
export function apply(ctx) {
  loadState();

  try {
    if (ctx.webServer && typeof ctx.webServer.register === 'function') {
      ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: QUESTION_API, handler: makeQuestionApi() }));
    }
  } catch (err) {
    logTool(`routes: FAIL ${err?.message || err}`);
  }

  ctx.commands.register({
    name: 'options-first',
    description:
      '切换「方向选项模式」：/options-first on|off|切换 · /options-first level light|mid|heavy（每个项目独立记忆）',
    input: { hint: 'on | off | 切换 | level light|mid|heavy' },
    handler: (invocation) => {
      const key = keyOf(invocation && invocation.agent);
      const raw = String((invocation && invocation.rawInput) || '').trim();
      const parts = raw
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      const head = parts[0] || '';

      if (head === 'level' || head === 'l') {
        const want = parts[1] || '';
        if (!want) {
          return {
            kind: 'success',
            text: `LEVEL ${getLevel(key)}（可选 light/mid/heavy）`,
          };
        }
        const next = LEVEL_ALIAS[want];
        if (!next) {
          return {
            kind: 'error',
            text: `不认识的档位：${want}（可选 light/mid/heavy）`,
          };
        }
        setLevel(key, next);
        return { kind: 'success', text: `LEVEL ${next}` };
      }

      const direct = LEVEL_ALIAS[head];
      if (direct && head !== 'on' && head !== 'off') {
        setLevel(key, direct);
        return { kind: 'success', text: `LEVEL ${direct}` };
      }

      let next;
      if (head === 'on') next = true;
      else if (head === 'off') next = false;
      else next = !getEnabled(key);
      setEnabled(key, next);
      return { kind: 'success', text: next ? 'ON' : 'OFF' };
    },
  });

  ctx.commands.register({
    name: 'options-first-status',
    description: '查询「方向选项模式」当前状态（ON/OFF，不切换）',
    handler: (invocation) => ({
      kind: 'success',
      text: getEnabled(keyOf(invocation && invocation.agent)) ? 'ON' : 'OFF',
    }),
  });

  ctx.commands.register({
    name: 'options-first-level',
    description: '查询当前强度档（light/mid/heavy，不切换）',
    handler: (invocation) => ({
      kind: 'success',
      text: getLevel(keyOf(invocation && invocation.agent)).toUpperCase(),
    }),
  });

  ctx.commands.register({
    name: 'options-first-history',
    description: '列出最近的弹页选择记录（沿用「上次那组」靠的就是它）',
    handler: () => {
      const entries = readHistory();
      if (entries.length === 0) {
        return { kind: 'success', text: '还没有记录。' };
      }
      const text = entries
        .slice(-HISTORY_INJECT)
        .map((e) => {
          const when =
            typeof e.at === 'string' ? e.at.slice(0, 16).replace('T', ' ') : '';
          const picked = Array.isArray(e.picked) ? e.picked.join(' / ') : '';
          return `${when} [${e.genre}] ${e.title || ''} → ${picked}`;
        })
        .join('\n');
      return { kind: 'success', text };
    },
  });

  ctx.commands.register({
    name: 'options-first-stats',
    description: '列出各会话弹过多少页（频率到底高不高，看这个）',
    handler: () => {
      const sessions = readStats().sessions || {};
      const rows = Object.keys(sessions).map((k) => {
        const row = sessions[k] || {};
        const pages = Number(row.pages) || 0;
        const ago = row.lastAt ? fmtAgo(row.lastAt) : '无记录';
        return `${pages} 页 · 上次 ${ago} · ${k}`;
      });
      return {
        kind: 'success',
        text: rows.length === 0 ? '还没弹过页。' : rows.join('\n'),
      };
    },
  });

  ctx.commands.register({
    name: 'options-first-forget',
    description: '清空弹页选择记录（不动 ON/OFF 开关与计数）',
    handler: () => {
      try {
        writeFileSync(
          HISTORY_FILE,
          JSON.stringify({ version: 1, entries: [] }),
          'utf8',
        );
        return { kind: 'success', text: 'history 已清空' };
      } catch (err) {
        return { kind: 'error', text: `清空失败：${String(err && err.message)}` };
      }
    },
  });

  // 提问存档（上半段）：弹页之前先把问题、选项和当时的 brief 落成 pending。
  // 放在闸门之前，且自己吞掉所有错误——存档坏了不能让提问被挡。
  ctx.on('tools/pre-execute', async (exec, next) => {
    try {
      recordAskStart(exec);
    } catch (err) {
      // 存档失败不影响提问本身
    }
    try {
      const key = keyOf(exec && exec.agent);
      if (!getEnabled(key)) return next();
      const verdict = checkDestructive(exec);
      if (!verdict) return next();
      return {
        kind: 'deny',
        reason: `${verdict.why} 会删东西。他说过「不乱删东西乱改文件，其余的都交给我了」——所以这一步要他自己点头。说明删什么、为什么删、能不能恢复；他同意后在命令末尾加 #opt-force 重试。`,
      };
    } catch (err) {
      return next();
    }
  });

  // 提问存档（下半段）：拿到结果就把 pending 改成 answered / error。
  // 中断时可能走不到这里——那它停在 pending，正好留作下次重弹。
  ctx.on('tools/post-execute', async (exec, result, next) => {
    try {
      recordAskEnd(exec, result);
    } catch (err) {
      // 存档失败不挡结果
    }
    return next();
  });

  // 工具层：brief 的 revision 与授权失效由代码保证，不靠我每轮记得加一、删字段。
  try {
    registerIntentTools(ctx);
  } catch (err) {
    // 工具注册失败不影响闸门、命令和提示词——降级回手写 JSON 那条路。
  }

  ctx.commands.register({
    name: 'options-first-intent',
    description: '看本会话的意图导航状态（stage / brief revision / 授权是否还有效）',
    handler: (invocation) => ({
      kind: 'success',
      text: intentDigest(keyOf(invocation && invocation.agent)),
    }),
  });

  // 下面两条是给界面用的。回一行 JSON（状态 + 六个字段），界面只在挂载、
  // 点「放行」之后各调一次——悬停提示读内存，不再发命令。
  ctx.commands.register({
    name: 'options-first-intent-line',
    description: '给界面用：一行 JSON（brief + 全局/本会话配置 + 弹页数 + 历史）',
    handler: (invocation) => ({
      kind: 'success',
      text: JSON.stringify(panelPayload(keyOf(invocation && invocation.agent))),
    }),
  });

  // 留着给别处单独取字段用；现在的界面不调它了（它要的数据 intent-line 已经带全）。
  ctx.commands.register({
    name: 'options-first-intent-fields',
    description: '给界面用：一行 JSON，brief 六个字段的当前内容',
    handler: (invocation) => ({
      kind: 'success',
      text: JSON.stringify(intentPayload(keyOf(invocation && invocation.agent))),
    }),
  });
  // 设置页那一页要的数据，一次给全。
  // 界面只读 brief——改 brief 必须走工具，revision+1 与旧授权作废是代码那一条路；
  // 界面要是能直接写字段，就等于给「改完还是旧授权」留了后门。
  // 设置页只给 slots 与 locale，拿不到当前会话 id。所以面板上让用户自己挑一份 brief：
  // 这条一次把 sessions/ 下所有 brief 的摘要吐出来，按更新时间倒序。
  ctx.commands.register({
    name: 'options-first-list',
    description: '给界面用：列出所有存过 brief 的会话（一行 JSON 数组）',
    handler: () => {
      const out = [];
      try {
        if (existsSync(INTENT_DIR)) {
          for (const file of readdirSync(INTENT_DIR)) {
            if (!file.endsWith('.json')) continue;
            const key = file.slice(0, -5);
            const rec = loadIntent(key);
            if (!rec) continue;
            const b = rec.brief || {};
            const rev = Number(b.revision) || 0;
            out.push({
              key: key,
              revision: rev,
              stage: String(rec.stage || 'unseen'),
              authorized: Boolean(rec.authorization && Number(rec.authorization.briefRevision) === rev),
              goal: String(b.goal || ''),
              updatedAt: String(b.updatedAt || ''),
            });
          }
        }
      } catch (err) {}
      out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      return { kind: 'success', text: JSON.stringify(out) };
    },
  });

  ctx.commands.register({
    name: 'options-first-panel',
    description: '给设置页用：一行 JSON（全局/本会话配置 + brief + 弹页计数 + 最近历史）',
    handler: (invocation) => {
      const key = keyOf(invocation && invocation.agent);
      const row = readStats().sessions[key] || {};
      return {
        kind: 'success',
        text: JSON.stringify({
          global: {
            enabled: Boolean(state.default),
            level: state.defaultLevel,
            gate: Boolean(state.gate),
          },
          session: {
            key,
            enabled: getEnabled(key),
            level: getLevel(key),
            gate: getGate(key),
            isOverride: {
              enabled: key !== '__global__' && state.projects[key] !== undefined,
              level: key !== '__global__' && state.levels[key] !== undefined,
              gate: key !== '__global__' && state.gates[key] !== undefined,
            },
          },
          brief: intentPayload(key),
          activeTemplate: getTemplate(key),
          templateIds: Object.keys(readTemplates().templates),
          templateList: Object.keys(readTemplates().templates).map((id) => ({
            id,
            label: (readTemplates().templates[id] || {}).label || id,
          })),
          pages: Number(row.pages) || 0,
          lastAt: typeof row.lastAt === 'string' ? row.lastAt : '',
          history: readHistory()
            .slice(-HISTORY_INJECT)
            .map((e) => ({
              genre: typeof e.genre === 'string' ? e.genre : '',
              title: typeof e.title === 'string' ? e.title : '',
              picked: Array.isArray(e.picked) ? e.picked.map(String).slice(0, 3) : [],
              at: typeof e.at === 'string' ? e.at : '',
            })),
        }),
      };
    },
  });

  // 选项模板：/options-first-template list · apply game · clear
  // 他说的「自动批量套用」= 一次把这大类里的题目全摆出来，不用每次现发散。
  ctx.commands.register({
    name: 'options-first-template',
    description:
      '选项模板：/options-first-template list · apply <id>（如 game）· clear（本会话生效）',
    input: { hint: 'list | apply <id> | clear' },
    handler: (invocation) => {
      const key = keyOf(invocation && invocation.agent);
      const raw = String((invocation && invocation.rawInput) || '').trim();
      const parts = raw.split(/\s+/).filter(Boolean);
      const head = (parts[0] || 'list').toLowerCase();
      const all = readTemplates().templates;
      const ids = Object.keys(all);

      if (head === 'list' || head === 'ls' || head === '') {
        if (!ids.length) {
          return {
            kind: 'error',
            text: `TEMPLATE 没有模板文件：${TEMPLATE_FILE}`,
          };
        }
        const cur = getTemplate(key);
        const rows = ids.map((id) => {
          const t = all[id] || {};
          const n = Array.isArray(t.questions) ? t.questions.length : 0;
          const mark = id === cur ? '*' : ' ';
          return `${mark} ${id} · ${t.label || ''} · ${n} 题${t.note ? ` · ${t.note}` : ''}`;
        });
        return { kind: 'success', text: `TEMPLATE（* = 本会话已套用）\n${rows.join('\n')}` };
      }

      if (head === 'clear' || head === 'off' || head === 'none') {
        setTemplate(key, '');
        return { kind: 'success', text: 'TEMPLATE ok cleared' };
      }

      if (head === 'apply' || head === 'use') {
        const id = parts[1] || '';
        if (!id) {
          return { kind: 'error', text: `TEMPLATE apply 要给 id，可选：${ids.join(' / ')}` };
        }
        if (!all[id]) {
          return { kind: 'error', text: `TEMPLATE 没有 ${id}，可选：${ids.join(' / ')}` };
        }
        setTemplate(key, id);
        const n = Array.isArray(all[id].questions) ? all[id].questions.length : 0;
        return {
          kind: 'success',
          text: `TEMPLATE ok ${id} · ${all[id].label || ''} · ${n} 题（下一个需求第一页照它出）`,
        };
      }

      return { kind: 'error', text: 'TEMPLATE 只认 list / apply <id> / clear' };
    },
  });

  // 设置页上的开关全走这一条：/options-first-set session level=light
  // scope=global|session，field=enabled|level|gate|clear；clear 不吃 value。
  ctx.commands.register({
    name: 'options-first-set',
    description: '给设置页用：/options-first-set session level=light（scope 可 global）',
    input: { hint: 'global|session field=value（level=light / enabled=1 / gate=1 / clear=1）' },
    handler: (invocation) => {
      const key = keyOf(invocation && invocation.agent);
      const raw = String((invocation && invocation.rawInput) || '').trim();
      const parts = raw.split(/\s+/).filter(Boolean);
      const scope = (parts[0] || '').toLowerCase();
      const pair = parts.slice(1).join(' ');
      if (scope !== 'global' && scope !== 'session') {
        return { kind: 'error', text: 'SET fail 第一段要写 global 或 session' };
      }
      const eq = pair.indexOf('=');
      const field = eq < 0 ? pair.trim().toLowerCase() : pair.slice(0, eq).trim().toLowerCase();
      const value = eq < 0 ? '' : pair.slice(eq + 1).trim().toLowerCase();
      const target = scope === 'global' ? '__global__' : key;
      const on = value === '1' || value === 'on' || value === 'true' || value === '开';

      if (!field) return { kind: 'error', text: 'SET fail 要给字段，例如 level=light' };

      if (field === 'enabled') {
        setEnabled(target, on);
        return { kind: 'success', text: `SET ok enabled=${on ? 1 : 0}` };
      }
      if (field === 'gate') {
        setGate(target, on);
        return { kind: 'success', text: `SET ok gate=${on ? 1 : 0}` };
      }
      if (field === 'level') {
        const name = LEVEL_ALIAS[value] || value;
        if (!LEVELS.includes(name)) {
          return { kind: 'error', text: 'SET fail 强度只有 light / mid / heavy' };
        }
        setLevel(target, name);
        return { kind: 'success', text: `SET ok level=${name}` };
      }
      if (field === 'clear') {
        if (scope === 'global') {
          return { kind: 'error', text: 'SET fail brief 是本会话的东西，只能清 session' };
        }
        const done = clearIntent(key);
        return done
          ? { kind: 'success', text: 'SET ok cleared' }
          : { kind: 'error', text: 'SET fail 删不掉，看看 sessions 目录还在不在' };
      }
      return { kind: 'error', text: `SET fail 不认识的字段：${field}` };
    },
  });

  // 他点界面上的「放行」就是他自己给的授权，所以这条命令不校验别的，
  // 只校验版本对得上——对不上就让界面把新 revision 再显示一次。
  ctx.commands.register({
    name: 'options-first-authorize',
    description: '给界面用：按当前 brief 版本放行（/options-first-authorize 4）',
    input: { hint: '<revision>（当前 brief 版本号）' },
    handler: (invocation) => {
      const key = keyOf(invocation && invocation.agent);
      const raw = String((invocation && invocation.rawInput) || '');
      const m = raw.match(/(\d+)/);
      if (!m) {
        return { kind: 'error', text: 'AUTH fail 要给版本号，例如 /options-first-authorize 4' };
      }
      const out = writeAuthorization(key, Number(m[1]), '界面点击放行');
      return out.ok
        ? { kind: 'success', text: `AUTH ok r${out.revision}` }
        : { kind: 'error', text: `AUTH fail ${out.why || '没授权'}` };
    },
  });

  ctx.systemPrompt.section({
    name: 'options-first-mode',
    order: 100,
    text: (context) => {
      const key = keyOf(context && context.agent);
      if (!getEnabled(key)) return '';
      return buildPrompt(key, getLevel(key));
    },
  });
}
