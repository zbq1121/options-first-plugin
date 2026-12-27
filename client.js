window.__ModuleLoader__.load({
  id: '@local/options-first',
  factory(require) {
    const React = require('react');
    const { useState, useCallback, useEffect, useRef } = React;
    const h = React.createElement;
    // 面板挂到 document.body（脱离输入框 composer 子树），换肤里作用域在
    // [data-composer-card] 的规则就不会漏到面板上。加载器没有 react-dom 时退回原位渲染。
    let createPortal = null;
    try {
      const ReactDOM = require('react-dom');
      createPortal = (ReactDOM && (ReactDOM.createPortal || (ReactDOM.default && ReactDOM.default.createPortal))) || null;
    } catch (err) {
      createPortal = null;
    }

    return {
      inject: ['slots', 'remote', 'remote.commands', 'locale'],
      apply(ctx) {
        const runCommand = (sessionId, line) =>
          ctx.remote.commands.execute(sessionId, line, []);

        // 问题式追问面板的宿主接口（同源 HTTP，不写会话记录）。
        const QUESTION_API = '/options-first/api';

        // 草稿留底（2026-12-19 伙伴在真机试答里选：「帮我留着草稿，切回上一轮还能看到」）。
        // 每一轮的问题 + 他勾到一半的选项和打的字都存在浏览器 localStorage，按会话分开。
        const DRAFT_PREFIX = 'options-first:q-drafts:v1:';
        const MAX_Q_HISTORY = 30;
        const readDraftStore = (sid) => {
          if (!sid) return null;
          try {
            const raw = window.localStorage.getItem(DRAFT_PREFIX + sid);
            if (!raw) return null;
            const v = JSON.parse(raw);
            if (!v || typeof v !== 'object') return null;
            return {
              cur: v.cur && typeof v.cur === 'object' && v.cur.id ? v.cur : null,
              draft: v.draft && typeof v.draft === 'object' ? v.draft : {},
              // 只认没提交的草稿：以前留过「已答」旧轮或被清空的条目不往回带。
              history: (Array.isArray(v.history) ? v.history : []).filter(
                (r) => r && typeof r === 'object' && r.status !== '已答' && hasDraftContent(r.draft),
              ),
            };
          } catch (err) {
            return null;
          }
        };
        const writeDraftStore = (sid, book) => {
          if (!sid) return;
          try {
            window.localStorage.setItem(DRAFT_PREFIX + sid, JSON.stringify(book));
          } catch (err) {
            // 存不进就算了，面板里这一轮仍然看得见
          }
        };
        const hasDraftContent = (draft) =>
          Object.keys(draft || {}).some((k) => {
            const a = draft[k];
            return Boolean(a && ((Array.isArray(a.selected) && a.selected.length) || String(a.custom || '').trim()));
          });
        // 「草稿」只算没交出去的：已答的那一轮进了历史，但不再提示草稿。
        const hasOpenDraft = (r) => Boolean(r && r.status !== '已答' && hasDraftContent(r.draft));
        const roundOf = (p) => ({
          id: String(p.id),
          title: String(p.title || '我想先问清楚'),
          questions: Array.isArray(p.questions) ? p.questions : [],
          askedAt: p.askedAt || '',
        });
        // 「（推荐）」写在选项文案末尾是约定标记：显示成官方那种小徽标，不混在标题文字里。
        const splitRecommended = (label) => {
          const raw = String(label == null ? '' : label);
          const m = /[\s]*[（(]\s*(?:推荐|recommended)\s*[）)]\s*$/i.exec(raw);
          if (!m) return { text: raw, rec: false };
          return { text: raw.slice(0, m.index).trimEnd() || raw.trim(), rec: true };
        };
        const answerHasValue = (a) =>
          Boolean(
            a &&
              ((Array.isArray(a.selected) && a.selected.length) || String(a.custom || '').trim()),
          );
        const answerIsDone = (a) => Boolean(answerHasValue(a) || (a && a.skipped));

        // 问题面板的样式：照官方 QuestionComposer 的结构和主题变量重写。
        // 颜色 / 圆角 / 阴影 / 字阶全部走 --dsw-* 变量，亮暗主题自动跟随。
        const QPANEL_CSS = `
.ofq-frame{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9997;width:min(var(--dsh-chat-content-width,760px),calc(100vw - 32px));display:flex;justify-content:center;box-sizing:border-box;font-family:inherit;text-align:left}
.ofq-card{display:flex;flex-direction:column;width:100%;max-width:100%;max-height:min(60vh,520px);padding:0 0 10px;border:0.5px solid transparent;border-radius:var(--dsw-radius-xl,16px);background:var(--dsw-specific-input-major,#1b1d24);color:var(--dsw-alias-label-primary,#e8ecf5);box-shadow:var(--dsw-elevation-panel,0 12px 40px rgba(0,0,0,.35));overflow:hidden;box-sizing:border-box}
.ofq-card *{box-sizing:border-box}
.ofq-min{max-height:none}
.ofq-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-shrink:0;padding:20px 20px 0 24px}
.ofq-minheader{padding-bottom:14px}
.ofq-headmain{min-width:0;flex:1}
.ofq-eyebrow{margin-bottom:5px;color:var(--dsw-alias-label-tertiary,#8b93a7);font-size:11px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ofq-title{margin:0;font-size:16px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary,#e8ecf5);white-space:pre-wrap;word-break:break-word}
.ofq-min .ofq-title{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.ofq-actions{display:flex;align-items:center;gap:4px;flex-shrink:0;margin-left:auto}
.ofq-body{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(127,127,127,.35)) transparent}
.ofq-body::-webkit-scrollbar{width:6px}
.ofq-body::-webkit-scrollbar-thumb{background:var(--dsw-alias-scrollbar-bg-l2,rgba(127,127,127,.35));border-radius:999px}
.ofq-body::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-scrollbar-hover-l2,rgba(127,127,127,.55))}
.ofq-qtitle{margin:5px 24px 0;color:var(--dsw-alias-label-primary,#e8ecf5);font-size:16px;line-height:22px;font-weight:500;white-space:pre-wrap;word-break:break-word}
.ofq-multitag{margin-left:6px;color:var(--dsw-alias-label-tertiary,#8b93a7);font-size:12px;font-weight:400}
.ofq-options{display:flex;flex-direction:column;gap:1px;margin:8px 0 0;padding:4px 12px}
.ofq-optionrow{position:relative;display:flex;width:100%;min-height:40px;flex-shrink:0}
.ofq-option{display:flex;align-items:flex-start;gap:8px;width:100%;min-height:40px;flex:1 1 auto;min-width:0;padding:8px 12px 8px 8px;border:0.5px solid transparent;border-radius:var(--dsw-radius-md,10px);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background-color 120ms ease,border-color 120ms ease}
@media (hover:hover){.ofq-option:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}}
.ofq-sel{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));border-color:var(--dsw-alias-border-l2,rgba(127,127,127,.3))}
.ofq-option:disabled{cursor:default}
.ofq-number{display:grid;place-items:center;flex:0 0 20px;width:20px;height:20px;margin-top:2px;border-radius:var(--dsw-radius-xs,6px);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.14));color:var(--dsw-alias-label-secondary,#8b93a7);font-size:12px;line-height:18px;font-weight:500}
.ofq-checkbox{display:grid;place-items:center;flex:0 0 20px;width:20px;height:20px;margin-top:2px;position:relative}
.ofq-checkbox::before{content:'';grid-area:1/1;width:14px;height:14px;box-sizing:border-box;border:0.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.45));border-radius:var(--dsw-radius-xs,4px);background:transparent}
.ofq-checkbox svg{grid-area:1/1;width:12px;height:12px;color:var(--dsw-alias-label-primary-foreground,#fff);opacity:0}
.ofq-checkbox.on::before{border-color:var(--dsw-alias-label-primary,#e8ecf5);background:var(--dsw-alias-label-primary,#e8ecf5)}
.ofq-checkbox.on svg{opacity:1}
.ofq-copy{display:flex;flex-direction:column;flex:1;flex-wrap:wrap;align-items:flex-start;gap:0 6px;min-width:0}
.ofq-line{display:flex;max-width:100%;align-items:baseline;flex-wrap:wrap;gap:2px 6px}
.ofq-label{font-size:14px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary,#e8ecf5);white-space:pre-wrap;word-break:break-word}
.ofq-badge{padding:0 4px;border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-specific-sidebar-nav-item-active-accent,rgba(79,124,255,.16));color:var(--dsw-alias-button-info-fill,#6aa3ff);font-size:11px;line-height:18px;font-weight:600;white-space:nowrap}
.ofq-description{display:block;max-width:100%;min-width:0;color:var(--dsw-alias-label-tertiary,#8b93a7);font-size:13px;line-height:20px;font-weight:400;white-space:pre-wrap;word-break:break-word}
.ofq-custom{display:flex;align-items:flex-start;gap:8px;width:100%;box-sizing:border-box;min-height:40px;padding:8px 6px;border:0.5px solid transparent;border-radius:var(--dsw-radius-md,10px);transition:background 120ms,border-color 120ms}
.ofq-custom:focus-within{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));border-color:var(--dsw-alias-border-l2,rgba(127,127,127,.3))}
.ofq-custom.ofq-focus{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));border-color:var(--dsw-alias-border-l2,rgba(127,127,127,.3))}
.ofq-custombox{flex:1;min-width:0;display:flex;flex-direction:column}
.ofq-textarea{display:block;width:100%;box-sizing:border-box;margin:0;padding:0;border:none;outline:none;background:transparent;resize:none;color:var(--dsw-alias-label-primary,#e8ecf5);font-family:inherit;font-size:14px;line-height:24px;font-weight:400;overflow-y:auto;max-height:144px}
.ofq-textarea::placeholder{color:var(--dsw-alias-label-tertiary,#8b93a7)}
.ofq-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-shrink:0;margin-top:12px;padding:0 24px 0 19px}
.ofq-pager{display:flex;align-items:center;gap:6px;flex-shrink:0}
.ofq-prog{padding:0 4px;color:var(--dsw-alias-label-secondary,#8b93a7);font-size:14px;line-height:24px;font-weight:500;white-space:nowrap;word-spacing:-2px}
.ofq-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:none;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary,#8b93a7);cursor:pointer;flex:0 0 auto}
@media (hover:hover){.ofq-iconbtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,#e8ecf5)}}
.ofq-iconbtn:disabled{opacity:.35;cursor:not-allowed}
.ofq-feedback{flex:1;min-width:0;text-align:right;color:var(--dsw-alias-state-error-primary,#e5484d);font-size:11px;line-height:16px}
.ofq-ro-hint{flex:1;min-width:0;text-align:right;color:var(--dsw-alias-label-tertiary,#8b93a7);font-size:11px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ofq-footactions{display:flex;align-items:center;gap:12px;flex-shrink:0;margin-left:auto}
.ofq-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;border:none;border-radius:var(--dsw-radius-md,10px);cursor:pointer;font-family:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary,#e8ecf5);background:transparent;padding:0 14px;height:36px}
.ofq-btn:disabled{cursor:not-allowed;opacity:.4}
.ofq-btn-sm{height:28px;font-size:12px;line-height:18px;padding:0 10px;border-radius:var(--dsw-radius-sm,8px)}
.ofq-btn.ofq-go{flex:0 0 auto;min-width:0;white-space:nowrap;background:var(--dsw-alias-button-primary-fill,#4f7cff);color:var(--dsw-alias-label-primary-foreground,#fff)}
@media (hover:hover){.ofq-go:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#5f88ff)}}
.ofq-outline{border:0.5px solid transparent;background:transparent;box-shadow:inset 0 0 0 var(--dsh-hairline-width,0.5px) var(--dsh-button-outline-color,var(--dsw-alias-border-l3,rgba(127,127,127,.4)))}
@media (hover:hover){.ofq-outline:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}}
@media (max-width:720px){.ofq-frame{bottom:12px}.ofq-header{padding:10px 12px 0 18px}.ofq-qtitle{margin:5px 18px 0;font-size:15px;line-height:21px}.ofq-options{padding:4px 8px}.ofq-footer{padding:0 10px 0;align-items:flex-end}}
`;

        // 命令回的是 { ok, value: { result: { text } } }，只取那一行正文。
        const readText = (result) => {
          const value = result && result.ok ? result.value : null;
          const inner = value && value.result ? value.result : null;
          return inner && typeof inner.text === 'string' ? inner.text : '';
        };

        const parseState = (result) => readText(result).trim() === 'ON';

        // 一条命令拿全：开关状态 + brief 状态 + 六个字段，都是 JSON。
        // 不再拆成两条——界面每发一条命令，对话里就多一行记录。
        const parseIntent = (text) => {
          try {
            const v = JSON.parse(String(text || '').trim());
            if (!v || typeof v !== 'object') return null;
            const arr = (x) => (Array.isArray(x) ? x.map(String) : []);
            return {
              revision: Number(v.revision) || 0,
              stage: String(v.stage || 'unseen'),
              authorized: Boolean(v.authorized),
              enabled: Boolean(v.enabled),
              goal: typeof v.goal === 'string' ? v.goal : '',
              included: arr(v.included),
              excluded: arr(v.excluded),
              deliverables: arr(v.deliverables),
              acceptance: arr(v.acceptance),
              unresolved: arr(v.unresolved),
              updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '',
              // intent-line 现在回的是整份 panelPayload（含全局/本会话/统计），
              // 这几个字段顺手带上，面板就不用再自己发命令去取。
              global: v.global && typeof v.global === 'object' ? v.global : {},
              session: v.session && typeof v.session === 'object' ? v.session : {},
              pages: Number(v.pages) || 0,
              lastAt: typeof v.lastAt === 'string' ? v.lastAt : '',
              history: Array.isArray(v.history) ? v.history : [],
              // 模板也得带上：右键「选项」时面板直接吃这份数据，不带就少一行。
              activeTemplate: typeof v.activeTemplate === 'string' ? v.activeTemplate : '',
              templateList: Array.isArray(v.templateList) ? v.templateList : [],
            };
          } catch (err) {
            return null;
          }
        };

        // 界面一挂载就发命令，而命令会在对话里留一行记录。
        // 切窗口再回来 = 重新挂载，于是每切一次多一行。
        // 所以把上一次拿到的 JSON 存进 sessionStorage：挂载先读缓存，
        // 只有缓存不存在、或者点过放行 / 清空 / 刷新之后，才真去发命令。
        const CACHE_PREFIX = 'options-first:payload:v2:';
        // 缓存 5 分钟就作废：我可能在后台改过 brief，
        // 一直拿旧的那份比显示空白的更糟。
        const CACHE_TTL_MS = 5 * 60 * 1000;

        const readCache = (sessionId) => {
          try {
            const raw = window.sessionStorage.getItem(CACHE_PREFIX + sessionId);
            if (!raw) return null;
            const hit = JSON.parse(raw);
            if (!hit || typeof hit !== 'object') return null;
            if (!(Date.now() - Number(hit.at || 0) < CACHE_TTL_MS)) return null;
            return parseIntent(JSON.stringify(hit.payload));
          } catch (err) {
            return null;
          }
        };

        const writeCache = (sessionId, payload) => {
          try {
            window.sessionStorage.setItem(
              CACHE_PREFIX + sessionId,
              JSON.stringify({ at: Date.now(), payload }),
            );
          } catch (err) {
            // 存不进就算了，下次多发一条而已
          }
        };

        const joinList = (v) => {
          if (!Array.isArray(v)) return '—';
          const items = v.map((x) => String(x).trim()).filter(Boolean);
          return items.length ? items.join('；') : '—';
        };

        const chip = {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          height: '24px',
          padding: '0 9px',
          borderRadius: '12px',
          border: '1px solid',
          background: 'transparent',
          fontSize: '12px',
          lineHeight: '20px',
        };

        // 一个组件装两样东西：「选项」开关 + brief 徽章。
        // 一个插槽只注册一次——同槽注册两次会被后一次顶掉，别赌实现。
        function OptionsFirstBar({ sessionId }) {
          const [enabled, setEnabled] = useState(false);
          const [loaded, setLoaded] = useState(false);
          const [toggling, setToggling] = useState(false);

          const [state, setState] = useState(null);
          const [authorizing, setAuthorizing] = useState(false);
          const [note, setNote] = useState('');

          const [fields, setFields] = useState(null);
          const [tip, setTip] = useState(null);
          const badgeRef = useRef(null);
          const closeTimer = useRef(null);
          // 问题式追问面板（2026-12-19）：走插件自建的同源 HTTP，不写会话记录。
          const [qState, setQState] = useState(null);
          const [qOpen, setQOpen] = useState(false);
          // qBook = 追问草稿簿：{ cur: 当前这轮的题目, draft: 当前草稿, history: [往轮（题干+草稿+结局）] }
          // 从 localStorage 恢复，刷新页面草稿也还在。
          const qInitRef = useRef(undefined);
          if (qInitRef.current === undefined) qInitRef.current = readDraftStore(sessionId);
          const [qBook, setQBook] = useState(() => {
            const s0 = qInitRef.current;
            return s0 ? s0 : { cur: null, draft: {}, history: [] };
          });
          const [qViewId, setQViewId] = useState('');
          const [qBusy, setQBusy] = useState(false);
          const [qMsg, setQMsg] = useState('');
          const [qPostedId, setQPostedId] = useState('');
          const [qWaiting, setQWaiting] = useState(false);
          // 官方那套是一页一题：qIndex 记翻到第几题（临时翻看草稿也用它），qMinimized 记折叠。
          const [qIndex, setQIndex] = useState(0);
          const [qMinimized, setQMinimized] = useState(false);
          const qSeenRef = useRef('');
          const qSubmittingRef = useRef('');
          // 右键「选项」就地开面板。宿主的 pluginNavigation 只能打开插件详情页
          // （openList/openBundle 都不认设置分区），跳过去看不到任何设置，
          // 所以不往那边绕，自己铺一层覆盖层。
          const [panelOpen, setPanelOpen] = useState(false);

          // 面板挂到 body 后：fixed 不再相对聊天列定位，也取不到 #root 里定义的 --dsh-chat-content-width。
          // 所以弹窗开着时量一下输入框卡片的位置与宽度，让面板和官方面板在同一条中线上、一样宽。
          const [panelBox, setPanelBox] = useState(null);
          useEffect(() => {
            if (!qOpen) return undefined;
            const measure = () => {
              try {
                if (typeof document.querySelector !== 'function') return;
                const el = document.querySelector('[data-composer-card]');
                if (!el || !el.getBoundingClientRect) return;
                const r = el.getBoundingClientRect();
                const w = Math.round(r.width);
                const l = Math.round(r.left);
                if (w > 0) setPanelBox((prev) => (prev && prev.w === w && prev.l === l ? prev : { w, l }));
              } catch (e) {}
            };
            measure();
            try { window.addEventListener('resize', measure); } catch (e) {}
            return () => { try { window.removeEventListener('resize', measure); } catch (e) {} };
          }, [qOpen]);



          // 挂载时一条命令拿全：开关状态 + brief 状态 + 六个字段。
          useEffect(() => {
            let cancelled = false;
            (async () => {
              if (!sessionId) {
                if (!cancelled) setLoaded(true);
                return;
              }
              try {
                // 先看缓存：切窗口回来不该再发命令
                const cached = readCache(sessionId);
                if (cached) {
                  if (!cancelled) {
                    setEnabled(cached.enabled);
                    setState(cached);
                    setFields(cached);
                  }
                  return;
                }
                const result = await runCommand(sessionId, '/options-first-intent-line');
                const parsed = parseIntent(readText(result));
                if (!cancelled && parsed) {
                  setEnabled(parsed.enabled);
                  setState(parsed);
                  setFields(parsed);
                  writeCache(sessionId, parsed);
                }
              } catch (err) {
                // 没状态就不显示，比显示假的强
              } finally {
                if (!cancelled) setLoaded(true);
              }
            })();
            return () => {
              cancelled = true;
            };
          }, [sessionId]);

          // 轮询「有没有一轮问题在等我答」。只有内容变了才 setState，避免空转重绘。
          useEffect(() => {
            if (!sessionId) return undefined;
            let stopped = false;
            let timer = null;
            const tick = async () => {
              if (stopped) return;
              try {
                const r = await fetch(
                  `${QUESTION_API}/state?session=${encodeURIComponent(sessionId)}`,
                  { credentials: 'same-origin', cache: 'no-store' },
                );
                if (r.ok) {
                  const data = await r.json();
                  if (!stopped && data && data.ok) {
                    const k = JSON.stringify({ p: data.pending || null, a: Boolean(data.stopArmed) });
                    setQState((prev) =>
                      prev && prev.__k === k
                        ? prev
                        : { __k: k, pending: data.pending || null, stopArmed: Boolean(data.stopArmed) },
                    );
                  }
                }
              } catch (err) {
                // 轮询失败不打扰用户，下一拍再试
              }
              if (!stopped) timer = setTimeout(tick, 800);
            };
            tick();
            return () => {
              stopped = true;
              if (timer) clearTimeout(timer);
            };
          }, [sessionId]);

          const pending = qState && qState.pending ? qState.pending : null;
          const pendingId = pending ? pending.id : '';
          const answers = qBook.cur && qBook.cur.id === pendingId ? qBook.draft || {} : {};

          // 草稿簿一变就写进 localStorage：刷新页面、切会话回来都还认得这一轮。
          useEffect(() => {
            writeDraftStore(sessionId, qBook);
          }, [sessionId, qBook]);

          // 来了一轮新问题：旧轮（连同没提交的草稿）收进历史，换上新的一轮并自动展开面板。
          useEffect(() => {
            if (!pendingId) return;
            setQBook((book) => {
              if (book.cur && book.cur.id === pendingId) return book;
              let hist = book.history;
              if (book.cur && hasDraftContent(book.draft)) {
                hist = [
                  ...hist,
                  { ...book.cur, draft: book.draft || {}, status: '未提交', archivedAt: Date.now() },
                ].slice(-MAX_Q_HISTORY);
              }
              return { cur: roundOf(pending), draft: {}, history: hist };
            });
            if (qSeenRef.current === pendingId) return;
            qSeenRef.current = pendingId;
            setQViewId('');
            setQPostedId('');
            setQWaiting(false);
            setQMsg('');
            setQIndex(0);
            setQMinimized(false);
            setQOpen(true);
            setPanelOpen(false);
          }, [pendingId]);

          // 这一轮在答之前就结束了（被中断 / 超时 / 别处答了）：没交的草稿归档留底，不丢。
          useEffect(() => {
            if (!qState || pendingId) return;
            setQBook((book) => {
              if (!book.cur) return book;
              if (qSubmittingRef.current === book.cur.id) return book;
              const entry = {
                ...book.cur,
                draft: book.draft || {},
                status: '未提交',
                archivedAt: Date.now(),
              };
              const keep = hasDraftContent(book.draft);
              return {
                cur: null,
                draft: {},
                history: keep ? [...book.history, entry].slice(-MAX_Q_HISTORY) : book.history,
              };
            });
          }, [pendingId, qState]);

		  // 交完答案后的小提示卡只是回执：12 秒内没等来下一问就自己收起来，别一直挂在屏幕上。
		  useEffect(() => {
		    if (!qWaiting || pendingId) return undefined;
		    const t = setTimeout(() => setQWaiting(false), 12000);
		    return () => clearTimeout(t);
		  }, [qWaiting, pendingId]);

		  // 单选：点即选中（换选项就替换、清空自己写的），并自动翻到下一题——照官方。
		  const toggleOption = useCallback((qid, label, multi) => {
            setQBook((book) => {
              const prev = book.draft || {};
              const cur = prev[qid] || { selected: [], custom: '' };
              let selected;
              if (multi) {
                selected = cur.selected.includes(label)
                  ? cur.selected.filter((x) => x !== label)
                  : [...cur.selected, label];
              } else {
                selected = [label];
              }
              const next = { ...cur, selected, skipped: false };
              if (!multi) next.custom = '';
              return { ...book, draft: { ...prev, [qid]: next } };
            });
          }, []);

          // 自己写：单选时清掉已选选项；多选时保留勾选，自己写的那段也算一项。
          const setCustom = useCallback((qid, text, multi) => {
            setQBook((book) => {
              const prev = book.draft || {};
              const cur = prev[qid] || { selected: [], custom: '' };
              const next = { ...cur, custom: text, skipped: false };
              if (!multi) next.selected = [];
              return {
                ...book,
                draft: { ...prev, [qid]: next },
              };
            });
          }, []);

          // 在「当前这一轮」和「往轮草稿」之间切换时回到第一题。
          const switchRound = useCallback((id) => {
            setQViewId(id);
            setQIndex(0);
            setQMsg('');
          }, []);

          const stopQuestions = useCallback(async () => {
            if (!sessionId || qBusy) return;
            setQBusy(true);
            try {
              const body = { session: sessionId };
              if (pending) body.id = pending.id;
              const r = await fetch(`${QUESTION_API}/stop`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
              });
              const data = await r.json().catch(() => ({}));
              if (data && data.ok) {
                setQBook((book) => {
                  if (!book.cur) return book;
                  if (!hasDraftContent(book.draft)) return { ...book, cur: null, draft: {} };
                  const entry = { ...book.cur, draft: book.draft, status: '停下了（草稿留底）', archivedAt: Date.now() };
                  return { cur: null, draft: {}, history: [...book.history, entry].slice(-MAX_Q_HISTORY) };
                });
                setQViewId('');
                setQOpen(false);
                setQWaiting(false);
                setQPostedId('');
                setQMsg('');
              } else {
                setQMsg((data && data.error) || '没停下，再点一次试试');
              }
            } catch (err) {
              setQMsg('没送到，再点一次试试');
            } finally {
              setQBusy(false);
            }
          }, [sessionId, qBusy, pending]);

          // forcedSkipId：最后一题点【跳过】时那题刚被标成跳过，state 还没回流，先记在参数里。
          const submitAnswers = useCallback(async (forcedSkipId) => {
            if (!sessionId || !pending || qBusy) return;
            const list = Array.isArray(pending.questions) ? pending.questions : [];
            const payload = list.map((q) => {
              const a = answers[q.id] || { selected: [], custom: '' };
              return {
                id: q.id,
                selected: Array.isArray(a.selected) ? a.selected : [],
                custom: String(a.custom || '').trim(),
              };
            });
            // 照官方：每一题都要么答了、要么点了跳过；有没答完的就跳回那一题并红字提示。
            const missing = list.findIndex(
              (q) => !(answerIsDone(answers[q.id]) || (forcedSkipId && q.id === forcedSkipId)),
            );
            if (missing >= 0) {
              setQIndex(missing);
              setQMsg('还有题没答，先答完或者点【跳过】。');
              return;
            }
            qSubmittingRef.current = pending.id;
            setQBusy(true);
            setQMsg('');
            try {
              const r = await fetch(`${QUESTION_API}/answer`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ session: sessionId, id: pending.id, answers: payload }),
              });
              const data = await r.json().catch(() => ({}));
              if (data && data.ok) {
                setQPostedId(pending.id);
                setQBook((book) => {
                  // 交出去的轮次不留底：历史里只留没提交的草稿。
                  return {
                    cur: null,
                    draft: {},
                    history: book.history.filter((x) => x.id !== pending.id),
                  };
                });
                setQViewId('');
                setQWaiting(true);
                setQOpen(false);
              } else {
                qSubmittingRef.current = '';
                setQMsg((data && data.error) || '提交没成功，再点一次试试');
              }
            } catch (err) {
              qSubmittingRef.current = '';
              setQMsg('没送到，再点一次试试');
            } finally {
              setQBusy(false);
            }
          }, [sessionId, pending, qBusy, answers]);

          const refreshIntent = useCallback(async () => {
            if (!sessionId) return null;
            try {
              const result = await runCommand(sessionId, '/options-first-intent-line');
              const parsed = parseIntent(readText(result));
              if (parsed) {
                setEnabled(parsed.enabled);
                setState(parsed);
                setFields(parsed);
                writeCache(sessionId, parsed);
              }
              return parsed;
            } catch (err) {
              return null;
            }
          }, [sessionId]);

          const openTip = useCallback(() => {
            const el = badgeRef.current;
            if (el && typeof el.getBoundingClientRect === 'function') {
              const r = el.getBoundingClientRect();
              const width = 360;
              const margin = 8;
              let left = r.left;
              if (typeof window !== 'undefined') {
                left = Math.min(left, window.innerWidth - width - margin);
              }
              left = Math.max(margin, left);
              const bottom =
                (typeof window !== 'undefined' ? window.innerHeight : 0) - r.top + 8;
              setTip({ left, bottom });
            }
          }, []);

          // 鼠标从徽章移到浮层要跨过几像素空隙，立刻关会抖。
          // 所以晚 180ms 再关，浮层自己也接住 hover —— 这样它才能滚动。
          const keepTip = useCallback(() => {
            if (closeTimer.current) {
              clearTimeout(closeTimer.current);
              closeTimer.current = null;
            }
          }, []);

          const closeTip = useCallback(() => {
            keepTip();
            closeTimer.current = setTimeout(() => setTip(null), 180);
          }, [keepTip]);

          const onToggle = useCallback(async () => {
            if (!sessionId || toggling || !loaded) return;
            setToggling(true);
            try {
              const result = await runCommand(sessionId, '/options-first');
              setEnabled(parseState(result));
            } catch (err) {
              // ignore transient failure
            } finally {
              setToggling(false);
            }
          }, [sessionId, toggling, loaded]);

          // 右键 = 就地开面板（不是跳设置页）。
          // 宿主的 pluginNavigation 只能打开插件详情页，那页里没有任何设置项，
          // 所以在这里铺一层覆盖层；数据走同一条 options-first-panel，
          // 跟设置页那份读的是同一份，不会分家。
          const openSettings = useCallback((event) => {
            if (event && event.preventDefault) event.preventDefault();
            setPanelOpen(true);
          }, []);

          const closePanel = useCallback(() => setPanelOpen(false), []);

          // 点一下 = 他自己给的授权，绑当前 revision。改过 brief 之后版本对不上，
          // 命令会拒，界面顺手把新版本显示回来。
          const onAuthorize = useCallback(async () => {
            if (!sessionId || authorizing || !state || state.authorized) return;
            const wanted = state.revision;
            setAuthorizing(true);
            try {
              const result = await runCommand(
                sessionId,
                `/options-first-authorize ${wanted}`,
              );
              const text = readText(result);
              if (text.indexOf('AUTH ok') === 0) {
                setNote('');
              } else {
                setNote(text.replace(/^AUTH fail\s*/, '') || '没放行');
              }
              await refreshIntent();
            } catch (err) {
              setNote('点击没送到');
            } finally {
              setAuthorizing(false);
            }
          }, [sessionId, authorizing, state, refreshIntent]);

          const briefReady = Boolean(state && state.revision);
          const authorized = briefReady && state.authorized;

          const nodes = [];

          nodes.push(
            h(
              'button',
              {
                key: 'switch',
                role: 'switch',
                'aria-checked': enabled,
                'aria-label': enabled ? '方向选项模式：已开启' : '方向选项模式：已关闭',
                title: enabled
                  ? '方向选项模式：已开启，点击关闭'
                  : '方向选项模式：已关闭，点击开启',
                type: 'button',
                onClick: onToggle,
                onContextMenu: openSettings,
                disabled: !sessionId || toggling || !loaded,
                style: {
                  ...chip,
                  borderColor: enabled
                    ? 'var(--dsw-alias-brand-primary)'
                    : 'var(--dsw-alias-border-l1)',
                  background: enabled ? 'var(--dsw-alias-brand-primary)' : 'transparent',
                  color: enabled
                    ? 'var(--dsw-alias-brand-text)'
                    : 'var(--dsw-alias-label-secondary)',
                  cursor: toggling ? 'progress' : 'pointer',
                  opacity: loaded && sessionId ? 1 : 0.5,
                },
              },
              '选项',
              enabled ? h('span', { 'aria-hidden': 'true' }, '✓') : null,
            ),
          );

          // 有待答问题时，「选项」旁边多一颗醒目的待答 chip，点一下展开。
          if (pending) {
            nodes.push(
              h(
                'button',
                {
                  key: 'qchip',
                  type: 'button',
                  onClick: () => {
                    setQMinimized(false);
                    setQOpen(true);
                  },
                  title: '有问题等你回答，点开',
                  style: {
                    ...chip,
                    borderColor: PAL.brand,
                    background: 'rgba(79,124,255,0.18)',
                    color: PAL.text,
                    cursor: 'pointer',
                    fontWeight: 600,
                  },
                },
                '待答 ' + (Array.isArray(pending.questions) ? pending.questions.length : 0) + ' 题',
              ),
            );
          }

          // 没有待答题、但手里有没交完的草稿：留一颗小 chip，点开能翻之前的轮次。
          if (!pending) {
            const drafted = qBook.history.filter(hasOpenDraft).length;
            if (drafted > 0) {
              nodes.push(
                h(
                  'button',
                  {
                    key: 'qhist',
                    type: 'button',
                    onClick: () => {
                      setQMinimized(false);
                      setQOpen(true);
                    },
                    title: '翻看之前没交完的草稿',
                    style: {
                      ...chip,
                      borderColor: PAL.line,
                      background: 'transparent',
                      color: PAL.muted,
                      cursor: 'pointer',
                    },
                  },
                  '草稿 ' + drafted,
                ),
              );
            }
          }

          const stopBtnStyle = {
            boxSizing: 'border-box',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '4px',
            height: '28px',
            padding: '0 10px',
            borderRadius: 'var(--dsw-radius-sm, 8px)',
            cursor: qBusy ? 'not-allowed' : 'pointer',
            fontFamily: 'inherit',
            fontSize: '12px',
            lineHeight: '18px',
            color: 'var(--dsw-alias-label-primary, #e8ecf5)',
            background: 'transparent',
            border: '0.5px solid transparent',
            boxShadow:
              'inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsh-button-outline-color, var(--dsw-alias-border-l3, rgba(127,127,127,.4)))',
            opacity: qBusy ? 0.4 : 1,
            flex: '0 0 auto',
          };
          const ghostBtnStyle = {
            padding: '5px 10px',
            borderRadius: '9px',
            border: '1px solid ' + PAL.line,
            background: 'transparent',
            color: PAL.muted,
            cursor: 'pointer',
            fontSize: '12px',
          };

          // 面板里看的是哪一轮：历史某一轮（只读，草稿留底）还是当前待答的这一轮。
          const histRound = qViewId ? qBook.history.find((r) => r.id === qViewId) || null : null;
          const liveRound = pending
            ? {
                id: pending.id,
                title: pending.title || '我想先问清楚',
                questions: Array.isArray(pending.questions) ? pending.questions : [],
              }
            : null;
          const autoHist = !liveRound && qBook.history.length ? qBook.history[qBook.history.length - 1] : null;
          const shownRound = histRound || liveRound || autoHist;
          const readOnlyView = histRound ? true : !liveRound;
          const shownDraft = histRound ? histRound.draft || {} : answers;
          const historyIndex = histRound ? qBook.history.findIndex((r) => r.id === histRound.id) : -1;
          const roundChipStyle = (active) => ({
            padding: '2px 9px',
            borderRadius: '999px',
            border: '0.5px solid ' + (active ? 'var(--dsw-alias-border-l2)' : 'transparent'),
            background: active ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
            color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-tertiary)',
            cursor: 'pointer',
            fontSize: '11px',
            lineHeight: '18px',
            font: 'inherit',
          });
          const hintText = readOnlyView
            ? histRound
              ? `草稿 ${historyIndex + 1} · ${histRound.status || '未提交'} · 只读，当时的草稿都留着`
              : '上一轮留底 · 只读，当时的草稿都留着'
            : '选一个（几个由题目定），或者自己写。答完点「提交回答」，我会接着问；不想答了就点【停下】，我来收尾。';
          const roundChips = qBook.history.length
            ? h(
                'div',
                {
                  key: 'rounds',
                  style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' },
                },
                [
                  ...qBook.history.map((r, i) =>
                    h(
                      'button',
                      {
                        key: 'rc-' + r.id,
                        type: 'button',
                        onClick: () => switchRound(r.id),
                        title: `${r.title || '那一轮'} · ${r.status || '未提交'}`,
                        style: roundChipStyle(Boolean(histRound && histRound.id === r.id)),
                      },
                      `草稿${i + 1}` + (r.status && r.status !== '未提交' ? ' · ' + r.status.replace(/（.*$/, '') : ''),
                    ),
                  ),
                  liveRound
                    ? h(
                        'button',
                        {
                          key: 'rc-live',
                          type: 'button',
                          onClick: () => switchRound(''),
                          title: '回到当前这一轮',
                          style: roundChipStyle(!histRound),
                        },
                        '本轮',
                      )
                    : null,
                ],
              )
            : null;

          // ── 问题面板（2026-12-19 伙伴选「视觉 + 布局和分步交互都照官方」）──────────
          // 结构、字阶、间距、按钮 / 徽标 / 勾选框照官方 QuestionComposer；颜色走主题变量。
          // 一页一题：单选点选即自动下一题，多选勾选，底部 跳过 / 下一题 / 提交，左上角 1 / N 翻页。
          const qList = shownRound && Array.isArray(shownRound.questions) ? shownRound.questions : [];
          const qIdx = qList.length ? Math.min(Math.max(qIndex, 0), qList.length - 1) : 0;
          const curQ = qList[qIdx] || null;
          const curA = curQ ? shownDraft[curQ.id] || { selected: [], custom: '', skipped: false } : null;
          const curOpts = curQ && Array.isArray(curQ.options) ? curQ.options : [];
          const lastQ = qList.length > 0 && qIdx >= qList.length - 1;
          const roHint = histRound
            ? `草稿 ${historyIndex + 1} · ${histRound.status || '未提交'} · 只读`
            : '上一轮留底 · 只读';

          const ofqChevron = (dir) =>
            h(
              'svg',
              { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
              h('path', {
                d:
                  dir === 'left'
                    ? 'M9.8 3.4L5.2 8l4.6 4.6'
                    : dir === 'right'
                      ? 'M6.2 3.4L10.8 8l-4.6 4.6'
                      : dir === 'down'
                        ? 'M3.6 6l4.4 4.4L12.4 6'
                        : 'M3.6 10l4.4-4.4L12.4 10',
                stroke: 'currentColor',
                strokeWidth: 1.5,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
              }),
            );
          const ofqCheckSvg = h(
            'svg',
            { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true' },
            h('path', {
              d: 'M2.4 6.3l2.2 2.2L9.6 3.7',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }),
          );
          const ofqPencilSvg = h(
            'svg',
            { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true' },
            h('path', {
              d: 'M8.4 1.9l1.7 1.7-5.6 5.6-2.2.5.5-2.2 5.6-5.6z',
              stroke: 'currentColor',
              strokeWidth: 1.2,
              strokeLinejoin: 'round',
            }),
          );

          // 下一题 / 提交：没答且没跳过就拦下来提示；最后一题才真提交。
          const continueFlow = () => {
            if (qBusy || !curQ) return;
            if (readOnlyView) {
              if (!lastQ) setQIndex(qIdx + 1);
              return;
            }
            // 之前点过「跳过」的题，回来再点下一题不再拦；重新选了或写了会清掉 skipped。
            if (!answerIsDone(curA)) {
              setQMsg(
                curQ.multi
                  ? '先选一个或多个，或者自己写一句；不想答就点【跳过】。'
                  : '先选一个，或者自己写一句；不想答就点【跳过】。',
              );
              return;
            }
            setQMsg('');
            if (!lastQ) {
              setQIndex(qIdx + 1);
              return;
            }
            submitAnswers();
          };
          // 跳过：把这一题标成跳过再走；最后一题跳过后直接提交（其余题必须已答或已跳过）。
          const skipFlow = () => {
            if (qBusy || readOnlyView || !curQ) return;
            const qid = curQ.id;
            setQBook((book) => {
              const prev = book.draft || {};
              const cur = prev[qid] || { selected: [], custom: '' };
              return { ...book, draft: { ...prev, [qid]: { ...cur, skipped: true } } };
            });
            setQMsg('');
            if (!lastQ) {
              setQIndex(qIdx + 1);
              return;
            }
            submitAnswers(qid);
          };

          const ofqOptions = curQ
            ? curOpts.map((opt, oi) => {
                const label = splitRecommended(opt.label);
                const on = Array.isArray(curA.selected) && curA.selected.includes(opt.label);
                return h(
                  'div',
                  {
                    key: 'o-' + oi,
                    className: 'ofq-optionrow',
                    'data-option-row': '',
                  },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'ofq-option' + (on ? ' ofq-sel' : '') + (readOnlyView ? ' ofq-ro' : ''),
                      // 跟官方 QuestionComposer 同一套无障碍语义：单选 radio / 多选 checkbox，勾没勾看 aria-checked。
                      // 皮肤（maid-atelier）的 [data-question-key] [role="radio"]:hover / [aria-checked="true"] 就认这个。
                      role: curQ.multi ? 'checkbox' : 'radio',
                      'aria-checked': on,
                      disabled: readOnlyView,
                      onClick: readOnlyView
                        ? undefined
                        : () => {
                            setQMsg('');
                            toggleOption(curQ.id, opt.label, curQ.multi);
                            if (!curQ.multi && !lastQ) setQIndex(qIdx + 1);
                          },
                    },
                    [
                      curQ.multi
                        ? h(
                            'span',
                            { key: 'ind', className: 'ofq-checkbox' + (on ? ' on' : ''), 'aria-hidden': 'true' },
                            ofqCheckSvg,
                          )
                        : h('span', { key: 'ind', className: 'ofq-number', 'aria-hidden': 'true' }, String(oi + 1)),
                      h('span', { key: 'copy', className: 'ofq-copy' }, [
                        h('span', { key: 'line', className: 'ofq-line' }, [
                          h('span', { key: 'label', className: 'ofq-label' }, label.text),
                          label.rec
                            ? h('span', { key: 'badge', className: 'ofq-badge' }, '推荐')
                            : null,
                        ]),
                        opt.description
                          ? h('span', { key: 'desc', className: 'ofq-description' }, String(opt.description))
                          : null,
                      ]),
                    ],
                  ),
                );
              })
            : [];

          const customText = curA ? String(curA.custom || '') : '';
          const showCustom =
            curQ &&
            curQ.allowCustom !== false &&
            (!readOnlyView || customText.trim().length > 0);
          const ofqCustom = showCustom
            ? h(
                'div',
                {
                  key: 'custom',
                  className: 'ofq-custom' + (customText.trim() ? ' ofq-focus' : ''),
                },
                [
                  curQ.multi
                    ? h(
                        'span',
                        {
                          key: 'ind',
                          className: 'ofq-checkbox' + (customText.trim() ? ' on' : ''),
                          'aria-hidden': 'true',
                        },
                        ofqCheckSvg,
                      )
                    : curOpts.length
                      ? h('span', { key: 'ind', className: 'ofq-number', 'aria-hidden': 'true' }, ofqPencilSvg)
                      : null,
                  h(
                    'div',
                    { key: 'box', className: 'ofq-custombox' },
                    readOnlyView
                      ? h('div', { className: 'ofq-label' }, customText)
                      : h('textarea', {
                          className: 'ofq-textarea',
                          rows: 1,
                          value: customText,
                          placeholder: curOpts.length ? '其他回答…' : '写你的回答…',
                          'aria-label': '其他回答',
                          onChange: (e) => {
                            setQMsg('');
                            setCustom(curQ.id, e.target.value, curQ.multi);
                          },
                          onInput: (e) => {
                            const t = e.target;
                            t.style.height = 'auto';
                            t.style.height = Math.min(t.scrollHeight, 144) + 'px';
                          },
                          ref: (el) => {
                            if (el) {
                              el.style.height = 'auto';
                              el.style.height = Math.min(el.scrollHeight, 144) + 'px';
                            }
                          },
                          onKeyDown: (e) => {
                            if (
                              e.key === 'Enter' &&
                              !e.shiftKey &&
                              !(e.nativeEvent && e.nativeEvent.isComposing)
                            ) {
                              e.preventDefault();
                              continueFlow();
                            }
                          },
                        }),
                  ),
                ],
              )
            : null;

          // 没有待答的轮次也没有草稿时 shownRound 是 null——这一行每次渲染都会算，必须先判空。
          const ofqEyebrow =
            ((shownRound && shownRound.title) || '我想先问清楚') + (readOnlyView ? ' · 草稿只读' : '');
          const ofqHeaderMain = h('div', { className: 'ofq-headmain' }, [
            h('div', { key: 'eyebrow', className: 'ofq-eyebrow', title: ofqEyebrow }, ofqEyebrow),
            qMinimized && curQ
              ? h('h2', { key: 'title', className: 'ofq-title' }, curQ.question)
              : null,
          ]);
          const ofqHeaderActions = h('div', { className: 'ofq-actions' }, [
            !readOnlyView && liveRound
              ? h(
                  'button',
                  {
                    key: 'stop',
                    type: 'button',
                    className: 'ofq-btn ofq-outline ofq-btn-sm',
                    onClick: stopQuestions,
                    disabled: qBusy,
                    title: '不答了，让它收尾',
                  },
                  '停下',
                )
              : null,
            h(
              'button',
              {
                key: 'min',
                type: 'button',
                className: 'ofq-iconbtn',
                onClick: () => setQMinimized((v) => !v),
                title: qMinimized ? '展开' : '先收起，稍后再答',
                'aria-label': qMinimized ? '展开' : '先收起',
              },
              ofqChevron(qMinimized ? 'up' : 'down'),
            ),
          ]);

          const ofqPager = qList.length
            ? h('div', { className: 'ofq-pager' }, [
                h(
                  'button',
                  {
                    key: 'prev',
                    type: 'button',
                    className: 'ofq-iconbtn',
                    disabled: qIdx <= 0 || qBusy,
                    onClick: () => {
                      setQMsg('');
                      setQIndex(Math.max(0, qIdx - 1));
                    },
                    title: '上一题',
                    'aria-label': '上一题',
                  },
                  ofqChevron('left'),
                ),
                h('span', { key: 'prog', className: 'ofq-prog' }, `${qIdx + 1} / ${qList.length}`),
                h(
                  'button',
                  {
                    key: 'next',
                    type: 'button',
                    className: 'ofq-iconbtn',
                    disabled: lastQ || qBusy,
                    onClick: () => {
                      setQMsg('');
                      setQIndex(Math.min(qList.length - 1, qIdx + 1));
                    },
                    title: '下一题',
                    'aria-label': '下一题',
                  },
                  ofqChevron('right'),
                ),
              ])
            : null;

          const ofqFootActions = readOnlyView
            ? liveRound
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'ofq-btn ofq-outline',
                    onClick: () => switchRound(''),
                  },
                  '回到当前这题',
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'ofq-btn ofq-outline',
                    onClick: () => setQOpen(false),
                  },
                  '收起',
                )
            : curQ
              ? [
                  h(
                    'button',
                    {
                      key: 'skip',
                      type: 'button',
                      className: 'ofq-btn ofq-outline',
                      onClick: skipFlow,
                      disabled: qBusy,
                    },
                    '跳过',
                  ),
                  h(
                    'button',
                    {
                      key: 'next',
                      type: 'button',
                      className: 'ofq-btn ofq-go',
                      onClick: continueFlow,
                      // 对齐官方：这题还没答（也没点跳过）时主按钮是禁用的，选完/写完自动亮起。
                      disabled: qBusy || !answerIsDone(curA),
                    },
                    qBusy ? '提交中…' : lastQ ? '提交' : '下一题',
                  ),
                ]
              : null;

          // <footer> 是给皮肤认的：maid-atelier 用 [data-question-key] footer > :last-child button:last-child 上主按钮渐变。
          const ofqFoot = h('footer', { className: 'ofq-footer' }, [
            ofqPager,
            readOnlyView
              ? h('span', { key: 'rohint', className: 'ofq-ro-hint', title: roHint }, roHint)
              : qMsg
                ? h('span', { key: 'fb', className: 'ofq-feedback', role: 'alert' }, qMsg)
                : h('span', { key: 'fb', className: 'ofq-feedback' }),
            h('div', { key: 'acts', className: 'ofq-footactions' }, ofqFootActions),
          ]);

          const ofqBody = curQ
            ? h('div', { key: 'body', className: 'ofq-body' }, [
                roundChips,
                h('h2', { key: 'qtitle', className: 'ofq-qtitle' }, [
                  curQ.question,
                  curQ.multi
                    ? h('span', { key: 'multi', className: 'ofq-multitag' }, '可多选')
                    : null,
                ]),
                h('div', { key: 'options', className: 'ofq-options' }, [...ofqOptions, ofqCustom]),
              ])
            : null;

          // 面板 DOM 照官方 QuestionComposer 的样子搭：根上挂 data-question-key，里面是 <section> + <header> + <footer>，
          // 选项是 role=radio/checkbox 的按钮，描述类名带 description。这样默认主题和换肤（如 maid-atelier 的
          // [data-question-key] 专属样式）都能套到面板上，而不是我们自建一套对不上的外观。
          const qPanelInline =
            qOpen && shownRound && curQ
              ? h(
                  'div',
                  {
                    key: 'qpanel',
                    role: 'dialog',
                    'aria-label': '问题式追问',
                    className: 'ofq-frame',
                    'data-question-key': String(shownRound.id || ''),
                    style: panelBox ? { left: (panelBox.l + panelBox.w / 2) + 'px', width: 'min(' + panelBox.w + 'px, calc(100vw - 32px))' } : undefined,
                  },
                  [
                    h('style', { key: 'css' }, QPANEL_CSS),
                    h(
                      'section',
                      {
                        key: 'card',
                        className: 'ofq-card' + (qMinimized ? ' ofq-min' : ''),
                      },
                      [
                        h(
                          'header',
                          {
                            key: 'head',
                            className: 'ofq-header' + (qMinimized ? ' ofq-minheader' : ''),
                          },
                          [ofqHeaderMain, ofqHeaderActions],
                        ),
                        qMinimized ? null : ofqBody,
                        qMinimized ? null : ofqFoot,
                      ],
                    ),
                  ],
                )
              : null;

          // 提交完、下一轮问题还没来：留一条小卡，随时可以点【停下】叫它收尾。
          const qWaitingNode =
            qWaiting && !pending && qPostedId
              ? h(
                  'div',
                  {
                    key: 'qwaiting',
                    style: {
                      position: 'fixed',
                      right: '24px',
                      bottom: '96px',
                      zIndex: 9997,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '8px 12px 8px 16px',
                      borderRadius: 'var(--dsw-radius-xl, 16px)',
                      border: '0.5px solid var(--dsw-alias-border-l2)',
                      background: 'var(--dsw-specific-input-major, #1b1d24)',
                      boxShadow: 'var(--dsw-elevation-panel, 0 12px 32px rgba(0,0,0,0.35))',
                      color: 'var(--dsw-alias-label-primary, #e8ecf5)',
                      maxWidth: 'calc(100vw - 24px)',
                      boxSizing: 'border-box',
                    },
                  },
                  [
                    h(
                      'span',
                      { key: 't', style: { fontSize: '13px', lineHeight: '18px' } },
                      qMsg || '回答已提交，等我接着问…',
                    ),
                    h(
                      'button',
                      {
                        key: 'stop',
                        type: 'button',
                        onClick: stopQuestions,
                        disabled: qBusy,
                        title: '不答了，让它收尾',
                        style: stopBtnStyle,
                      },
                      '停下',
                    ),
                  ],
                )
              : null;

          const panelNode = panelOpen
            ? h(
                'div',
                {
                  key: 'panel-mask',
                  onClick: closePanel,
                  style: {
                    position: 'fixed',
                    inset: 0,
                    zIndex: 9998,
                    background: 'rgba(0,0,0,0.35)',
                  },
                },
                h(
                  'div',
                  {
                    onClick: (e) => e.stopPropagation(),
                    style: {
                      position: 'absolute',
                      right: '24px',
                      bottom: '104px',
                      width: '420px',
                      maxHeight: 'calc(100vh - 300px)',
                      overflowY: 'auto',
                      borderRadius: '12px',
                      border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.14))',
                      background: 'var(--dsw-alias-bg-elevated, rgba(20,23,31,0.99))',
                      boxShadow: '0 18px 48px rgba(0,0,0,0.45)',
                      padding: '14px 16px',
                      color: 'var(--dsw-alias-label-primary, #e8ecf5)',
                    },
                  },
                  h(
                    'div',
                    {
                      style: {
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginBottom: '8px',
                      },
                    },
                    h('span', { style: { fontSize: '13px', fontWeight: 600 } }, '选项'),
                    h(
                      'button',
                      {
                        type: 'button',
                        onClick: closePanel,
                        title: '关闭',
                        style: {
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--dsw-alias-label-secondary, #8b93a7)',
                          cursor: 'pointer',
                          fontSize: '14px',
                          lineHeight: '18px',
                          padding: '0 2px',
                        },
                      },
                      '×',
                    ),
                  ),
                  h(OptionsFirstSettings, {
                    sessionId,
                    data: state,
                    onClose: closePanel,
                  }),
                ),
              )
            : null;
          const qPanelNode =
            qPanelInline && createPortal ? createPortal(qPanelInline, document.body) : qPanelInline;

          return h(
            React.Fragment,
            null,
            h(
              'span',
              { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
              nodes,
            ),
            panelNode,
            qPanelNode,
            qWaitingNode,
          );
        }

        // ── 设置页分区（右键「选项」跳到这里）──────────────────────────
        // 数据只走一条命令 options-first-panel（一次给全），改动走 options-first-set。
        // brief 只读是刻意的：revision+1 和旧授权作废必须只由代码那条路走，
        // 界面多一个能编辑的框，就多一条绕过它的路。
        const PAL = {
          text: 'var(--dsw-alias-label-primary, #e8ecf5)',
          muted: 'var(--dsw-alias-label-secondary, #8b93a7)',
          line: 'var(--dsw-alias-border-l1, rgba(255,255,255,0.12))',
          brand: 'var(--dsw-alias-brand-primary, #4f7cff)',
        };

        const LEVEL_WORDS = [
          ['light', '轻'],
          ['mid', '中'],
          ['heavy', '重'],
        ];

        const STAGE_WORDS = {
          unseen: '还没开始',
          diagnosing: '正在诊断',
          clarifying: '正在澄清',
          brief_ready: 'brief 就绪，等放行',
          awaiting_authorization: '等放行',
          authorized: '已放行',
          done: '已完成',
          cancelled: '已取消',
        };

        function pillStyle(active) {
          return {
            padding: '3px 10px',
            borderRadius: '999px',
            border: '1px solid ' + (active ? PAL.brand : PAL.line),
            background: active ? 'rgba(79,124,255,0.16)' : 'transparent',
            color: active ? PAL.brand : PAL.text,
            fontSize: '12px',
            lineHeight: '18px',
            cursor: 'pointer',
            fontFamily: 'inherit',
          };
        }

        function OptionsFirstSettings(props) {
          // 设置页只拿到 slots 与 locale，没有当前会话 id。所以这里改由用户挑一份 brief。
          const fallbackId = (props && (props.sessionId || props.activeSessionId)) || null;
          const [pid, setPid] = useState(fallbackId);
          const [keys, setKeys] = useState(null);
          const sessionId = pid;
          // 从「选项」右键打开时，父组件已经把整份数据递过来了——
          // 再发一次命令，对话流里就多一行回显。
          const incoming = (props && props.data) || null;
          const [data, setData] = useState(incoming);
          const [note, setNote] = useState('');
          const [loaded, setLoaded] = useState(false);
          const [busy, setBusy] = useState(false);

          const refresh = useCallback(async () => {
            if (!sessionId) {
              setLoaded(true);
              return null;
            }
            try {
              const result = await runCommand(sessionId, '/options-first-panel');
              const text = readText(result);
              if (!text) {
                setNote('读不到状态：面板命令没有回话');
                return null;
              }
              const parsed = JSON.parse(text);
              setData(parsed);
              setNote('');
              return parsed;
            } catch (err) {
              setNote('读面板数据失败：' + String(err && err.message ? err.message : err));
              return null;
            } finally {
              setLoaded(true);
            }
          }, [sessionId]);

          const send = useCallback(
            async (line) => {
              if (!sessionId || busy) return;
              setBusy(true);
              try {
                const result = await runCommand(sessionId, line);
                const text = readText(result).trim();
                const ok =
                  text.indexOf('SET ok') === 0 ||
                  text.indexOf('AUTH ok') === 0 ||
                  text.indexOf('TEMPLATE ok') === 0;
                setNote(ok ? '' : text || '命令没回到结果');
                // 模板只是本会话的一个标记，结果本地就能改，别再回一条
                // /options-first-panel 把整份 JSON 打进对话流。宿主的
                // command 生命周期那一行仍会留（插件关不掉），但不翻倍。
                const m = line.match(/^\/options-first-template\s+(apply|clear)\s*(\S*)/);
                if (ok && m) {
                  const next = m[1] === 'apply' ? m[2] : '';
                  setData((prev) => (prev ? Object.assign({}, prev, { activeTemplate: next }) : prev));
                  return;
                }
                await refresh();
              } catch (err) {
                setNote('没送到');
              } finally {
                setBusy(false);
              }
            },
            [sessionId, busy, refresh],
          );

          const loadList = useCallback(async () => {
            const anchor = fallbackId || 'settings';
            try {
              const result = await runCommand(anchor, '/options-first-list');
              const text = readText(result);
              const arr = text ? JSON.parse(text) : [];
              const safe = Array.isArray(arr) ? arr : [];
              setKeys(safe);
              setPid((prev) => prev || (safe.length > 0 ? safe[0].key : null));
              return safe;
            } catch (err) {
              setKeys([]);
              return [];
            }
          }, [fallbackId]);

          useEffect(() => {
            if (!fallbackId) void loadList();
          }, [fallbackId, loadList]);

          useEffect(() => {
            if (incoming) {
              setData(incoming);
              setLoaded(true);
              return;
            }
            void refresh();
          }, [incoming, refresh]);

          const wrap = (children) =>
            h(
              'div',
              {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  fontSize: '13px',
                  color: PAL.text,
                  fontFamily: 'inherit',
                  padding: '2px 0 10px',
                },
              },
              children,
            );

          if (!loaded) {
            return wrap(h('div', { style: { color: PAL.muted } }, '读取中…'));
          }
          const keyList = Array.isArray(keys) ? keys : [];
          const picker =
            keyList.length > 1
              ? h(
                  'div',
                  { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' } },
                  keyList.map((item) =>
                    h(
                      'button',
                      {
                        key: 'k-' + item.key,
                        type: 'button',
                        style: pillStyle(item.key === sessionId),
                        onClick: () => setPid(item.key),
                      },
                      item.key === sessionId
                        ? 'r' + (item.revision || 0) + ' · 当前'
                        : 'r' + (item.revision || 0) + ' · ' + String(item.key).slice(0, 6),
                    ),
                  ),
                )
              : null;

          if (!sessionId) {
            return wrap([
              picker,
              h(
                'div',
                { style: { color: PAL.muted, lineHeight: '20px' } },
                keyList.length === 0
                  ? '还没有任何一份 brief。对话里落过一次之后，这里就能挑。'
                  : '还没选中一份 brief。上面那份列表里点一个。',
              ),
            ]);
          }
          if (!data) {
            return wrap(h('div', { style: { color: PAL.muted } }, note || '读不到状态。'));
          }

          const g = data.global || {};
          const s = data.session || {};
          const ov = s.isOverride || {};
          // intent-line 回的 panelPayload 把 brief 的字段摊在顶层（没有嵌套 brief），
          // 设置页 refresh 回的则是嵌套的。两种都认。
          const b =
            data.brief && typeof data.brief === 'object' ? data.brief : data;

          const section = (title, children) =>
            h(
              'div',
              { style: { marginTop: '16px' } },
              h('div', { style: { fontSize: '12px', color: PAL.muted, marginBottom: '7px' } }, title),
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, children),
            );

          const row = (label, node) =>
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
              h('span', { style: { width: '78px', flex: '0 0 auto', color: PAL.muted } }, label),
              node,
            );

          const choice = (key, text, active, line) =>
            h(
              'button',
              {
                key,
                type: 'button',
                style: pillStyle(active),
                disabled: busy,
                onClick: () => send(line),
              },
              text,
            );

          const globalRows = [
            row('全局开关', [
              choice('g-on', '开', Boolean(g.enabled), '/options-first-set global enabled=1'),
              choice('g-off', '关', !g.enabled, '/options-first-set global enabled=0'),
            ]),
            row(
              '强度',
              LEVEL_WORDS.map(([key, word]) =>
                choice('g-lv-' + key, word, g.level === key, '/options-first-set global level=' + key),
              ),
            ),
            row('破坏性闸门', [
              choice('g-gt-on', '开', Boolean(g.gate), '/options-first-set global gate=1'),
              choice('g-gt-off', '关', !g.gate, '/options-first-set global gate=0'),
            ]),
          ];

          const sessionRows = [
            row('本会话开关', [
              choice('s-on', '开', Boolean(s.enabled), '/options-first-set session enabled=1'),
              choice('s-off', '关', !s.enabled, '/options-first-set session enabled=0'),
            ]),
            row(
              '强度',
              LEVEL_WORDS.map(([key, word]) =>
                choice('s-lv-' + key, word, s.level === key, '/options-first-set session level=' + key),
              ),
            ),
            row(
              '闸门',
              LEVEL_WORDS.length
                ? [
                    choice('s-gt-on', '开', Boolean(s.gate), '/options-first-set session gate=1'),
                    choice('s-gt-off', '关', !s.gate, '/options-first-set session gate=0'),
                  ]
                : [],
            ),
          ];

          const tplList = Array.isArray(data.templateList)
            ? data.templateList
            : (Array.isArray(data.templateIds) ? data.templateIds : []).map((id) => ({ id, label: id }));
          const activeTpl = data.activeTemplate || '';
          const templateRow = tplList.length
            ? row('选项模板', [
                ...tplList.map((t) =>
                  choice(
                    'tpl-' + t.id,
                    t.label,
                    activeTpl === t.id,
                    '/options-first-template apply ' + t.id,
                  ),
                ),
                choice('tpl-none', '不套', !activeTpl, '/options-first-template clear'),
              ])
            : null;

          const overrideNote =
            ov.enabled || ov.level || ov.gate
              ? '这一列里的选项跟全局不一样，说明本会话覆盖过。'
              : '这一列全跟着全局走，没单独设过。';

          let briefBlock;
          if (!b.revision) {
            briefBlock = h(
              'div',
              { style: { color: PAL.muted, lineHeight: '20px' } },
              '本会话还没有 brief。等下一次需求弹完页，它会自动落到磁盘上。',
            );
          } else {
            const fields = [
              ['目标', b.goal || ''],
              ['要做', joinList(b.included)],
              ['不做', joinList(b.excluded)],
              ['交什么', joinList(b.deliverables)],
              ['算成了', joinList(b.acceptance)],
              ['没定', joinList(b.unresolved)],
            ];
            briefBlock = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
              h(
                'div',
                { key: 'head', style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                [
                  h('span', { key: 'r', style: { fontSize: '13px', color: PAL.text } }, 'r' + b.revision),
                  h(
                    'span',
                    { key: 'st', style: { fontSize: '12px', color: b.authorized ? PAL.brand : PAL.muted } },
                    STAGE_WORDS[b.stage] || b.stage,
                  ),
                  b.authorized
                    ? null
                    : h(
                        'button',
                        {
                          key: 'auth',
                          type: 'button',
                          style: pillStyle(true),
                          disabled: busy,
                          onClick: () => send('/options-first-authorize ' + b.revision),
                        },
                        '放行这一版',
                      ),
                  h(
                    'button',
                    {
                      key: 'clear',
                      type: 'button',
                      style: pillStyle(false),
                      disabled: busy,
                      onClick: () => send('/options-first-set session clear=1'),
                    },
                    '清空',
                  ),
                ],
              ),
              ...fields.map((pair) =>
                h(
                  'div',
                  { key: 'f-' + pair[0], style: { display: 'flex', gap: '8px', lineHeight: '19px' } },
                  h('span', { key: 'k', style: { width: '52px', flex: '0 0 auto', color: PAL.muted } }, pair[0]),
                  h(
                    'span',
                    { key: 'v', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', flex: '1 1 auto' } },
                    pair[1] || '—',
                  ),
                ),
              ),
            ]);
          }

          const history = Array.isArray(data.history) ? data.history : [];
          const statsBlock = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
            h(
              'div',
              { key: 'pages', style: { color: PAL.muted } },
              '本会话弹了 ' + (data.pages || 0) + ' 页' + (data.lastAt ? ' · 最近一次 ' + data.lastAt : ''),
            ),
            ...history.map((entry, index) =>
              h(
                'div',
                {
                  key: 'h-' + index,
                  style: { display: 'flex', gap: '8px', lineHeight: '19px', color: PAL.text },
                },
                h('span', { key: 'g', style: { color: PAL.muted, flex: '0 0 auto' } }, entry.genre || '—'),
                h(
                  'span',
                  { key: 't', style: { flex: '1 1 auto', wordBreak: 'break-word' } },
                  entry.title || '（没标题）',
                ),
              ),
            ),
          ]);

          return wrap([
            picker,
            h('div', { key: 'title', style: { fontSize: '14px', fontWeight: 600 } }, '方向选项模式'),
            h(
              'div',
              { key: 'sub', style: { fontSize: '12px', color: PAL.muted, marginTop: '2px', lineHeight: '18px' } },
              '两层生效：全局默认，本会话可以覆盖。brief 只能看不能改——改它要让 revision +1、把旧授权作废，那一步必须走代码。',
            ),
            section('全局（新会话的默认）', globalRows),
            section('本会话', [
              h('div', { key: 'ov', style: { fontSize: '12px', color: PAL.muted } }, overrideNote),
              ...sessionRows,
              templateRow,
              templateRow
                ? h(
                    'div',
                    { key: 'tplhint', style: { fontSize: '12px', color: PAL.muted, lineHeight: '18px' } },
                    '套上之后，这个会话的下一个需求第一页直接按模板出（一次全摆出来），不套就照常发散。模板文件在插件目录的 templates.json，可以自己加。',
                  )
                : null,
            ]),
            section('这一次的 brief', briefBlock),
            section('记录', statsBlock),
            note
              ? h('div', { key: 'note', style: { marginTop: '12px', fontSize: '12px', color: PAL.muted } }, note)
              : null,
          ]);
        }

        ctx.slots.inject('conversation.input.left', () =>
          ctx.slots.register(
            { name: 'conversation.input.left', id: 'options-first', order: 40 },
            OptionsFirstBar,
          ),
        );
      },
    };
  },
});
